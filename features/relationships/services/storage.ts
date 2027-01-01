import { createDeferred } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { UserIdSchema } from '~/schemas/shared/identity'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import {
  expireRelationship,
  mergeRelationship,
  RelationshipSchema,
} from '../utils/model'
import type { Deferred } from '@ntnyq/utils'
import type { UpdateSchema } from '../utils/model'

/**
 * Bound total storage across accounts and keep the newest entries.
 */
const CACHE_LIMIT = 1500

/**
 * Keep field clocks internal to the cache, outside the page message schema.
 */
const EntrySchema = v.object({
  ...RelationshipSchema.entries,
  viewerId: UserIdSchema,
  followingAt: v.optional(SafeIntegerSchema),
  followedByAt: v.optional(SafeIntegerSchema),
  followersAt: v.optional(SafeIntegerSchema),
})

/**
 * Skip malformed records, expired fields and unrelated accounts.
 * @param value - Local storage snapshot.
 * @param viewerId - Optional account filter for a content script.
 * @returns Live account-scoped records.
 */
export function readRelationships(value: unknown, viewerId?: string) {
  const entries: v.InferOutput<typeof EntrySchema>[] = []

  if (!Array.isArray(value)) {
    return entries
  }

  for (const item of value) {
    if (viewerId && item?.viewerId !== viewerId) {
      continue
    }

    if (
      !v.is(EntrySchema, item)
      || [
        item.followingAt,
        item.followedByAt,
        item.followersAt,
        item.actionAt,
      ].some(time => time !== undefined && time > item.at)
    ) {
      continue
    }

    const live = expireRelationship(item)

    if (live) {
      entries.push(live === item ? item : { ...live, viewerId: item.viewerId })
    }

    if (entries.length === CACHE_LIMIT) {
      break
    }
  }

  return entries
}

/**
 * Updates submitted by validated extension tabs.
 */
type Update = v.InferOutput<typeof UpdateSchema>

/**
 * Serialize read-modify-write cycles in the background across all tabs.
 */
let pending = Promise.resolve()

/**
 * Combine bursts of timeline observations without delaying explicit actions.
 */
let batch: Update[] = []
/**
 * Upper limit on the time spent collecting one batch.
 */
let timer: ReturnType<typeof setTimeout> | undefined
/**
 * Shared acknowledgement for all requests in the pending batch.
 */
let completion: Deferred<void> | undefined

/**
 * Commit a single storage transaction and resolve all waiting tabs after the write.
 */
function flush() {
  clearTimeout(timer)
  const updates = batch
  const waiting = completion

  batch = []
  completion = undefined
  const task = pending.then(async () => {
    const { relationships } = await browser.storage.local.get('relationships')
    const records = readRelationships(relationships)

    if (
      !updates.length
      && (!Array.isArray(relationships)
        || (relationships.length === records.length
          && records.every((entry, i) => entry === relationships[i])))
    ) {
      return
    }

    const entries = new Map(
      records.map(item => [`${item.viewerId}/${item.id}`, item]),
    )

    for (const { viewerId, items } of updates) {
      for (const item of items) {
        if (item.id === viewerId) {
          continue
        }

        const key = `${viewerId}/${item.id}`

        entries.set(key, {
          ...mergeRelationship(entries.get(key), item),
          viewerId,
        })
      }
    }

    await browser.storage.local.set({
      relationships: [...entries.values()]
        .sort((a, b) => b.at - a.at)
        .slice(0, CACHE_LIMIT),
    })
  })

  pending = task.then(waiting?.resolve).catch(waiting?.reject)
}

/**
 * Batch observations for up to 100 ms. Flush immediately on actions or daily cleanup.
 * @param update - Omit for expiry only.
 * @returns Completion of the shared storage write.
 */
export function saveRelationships(update?: Update) {
  if (!completion) {
    completion = createDeferred<void>()
    timer = setTimeout(flush, 100)
  }

  const task = completion.promise

  if (update) {
    batch.push(update)
  }

  if (
    !update
    || batch.length >= 20
    || update.items.some(item => item.actionAt !== undefined)
  ) {
    flush()
  }

  return task
}
