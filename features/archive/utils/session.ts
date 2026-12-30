import { browser } from '#imports'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { normalizeImageUrl } from '~/utils/video/images'
import { getSourceKey } from './archiveScheduler'
import type { ArchiveMediaRecord } from '~/schemas/archive/model'
import type { ArchiveOutputs } from '../types'

// Leave room for the shared queue's own GIF and image sources.
/**
 * Maximum estimated session storage in bytes for one archive task.
 */
const MAX_TASK_BYTES = 5 * 1024 * 1024
/**
 * Combined archive budget in bytes, reserving space for other queue sources.
 */
const MAX_TOTAL_BYTES = 7 * 1024 * 1024
/**
 * Measures serialized session entries in UTF-8 bytes.
 */
const encoder = new TextEncoder()
/**
 * Estimated byte size of each stored archive source by session key.
 */
const sizes = new Map<string, number>()
/**
 * Retry previews for already saved files yield space to active downloads.
 */
const disposableKeys = new Set<string>()
/**
 * Aggregate source bytes indexed by archive task ID.
 */
const byTask = new Map<string, number>()
/**
 * Estimated bytes across all tracked archive sources.
 */
let total = 0
/**
 * Whether the existing session entries have been accounted for.
 */
let isInitialized = false

/**
 * Adjusts task and global usage by the change in one entry's size.
 *
 * @param key - Session key containing the owning task ID.
 * @param bytes - Replacement byte count, or zero to remove the entry.
 */
function track(key: string, bytes: number) {
  const id = key.split(':')[1]

  if (!id) {
    return
  }

  const diff = bytes - (sizes.get(key) ?? 0)

  total += diff
  byTask.set(id, (byTask.get(id) ?? 0) + diff)

  if (bytes) {
    sizes.set(key, bytes)
  } else {
    disposableKeys.delete(key)
    sizes.delete(key)
  }
}

/**
 * Estimates storage from the key and JSON-serialized source together.
 *
 * @param key - Session storage key included in the byte estimate.
 * @param value - Source data to serialize for the estimate.
 */
const size = (key: string, value: unknown) =>
  encoder.encode(key + JSON.stringify(value)).length

/**
 * Rebuilds in-memory accounting from surviving archive session entries once.
 */
async function initialize() {
  if (isInitialized) {
    return
  }

  for (const [key, value] of Object.entries(
    await browser.storage.session.get(null),
  )) {
    if (key.startsWith('archive:')) {
      track(key, size(key, value))

      if (
        value
        && typeof value === 'object'
        && 'disposable' in value
        && value.disposable === true
      ) {
        disposableKeys.add(key)
      }
    }
  }

  isInitialized = true
}

/**
 * Stores requests and optional previews within both session budgets.
 *
 * @param rows - Projected outputs marked unavailable in place if required storage fails.
 * @param options - Storage priority for the whole batch.
 * @param options.disposable - Cache skipped files only while both budgets are below half capacity.
 */
export async function storeSessionSources(
  rows: ArchiveOutputs,
  { disposable = false }: { disposable?: boolean } = {},
) {
  if (!rows.length) {
    return
  }

  await initialize()
  const values: Record<string, unknown> = {}
  const previous = new Map<string, number>()

  for (const { item, request, preview } of rows) {
    if (!request) {
      continue
    }

    const key = getSourceKey(item)
    const source = disposable
      ? { request, preview, disposable }
      : preview && request.type !== DOWNLOAD_MESSAGES.downloadImage
        ? { request, preview }
        : request
    const bytes = size(key, source)
    let diff = bytes - (sizes.get(key) ?? 0)

    if (disposable) {
      if (
        sizes.has(key)
        || total + diff > MAX_TOTAL_BYTES / 2
        || (byTask.get(item.taskId) ?? 0) + diff > MAX_TASK_BYTES / 2
      ) {
        continue
      }
    } else if (
      disposableKeys.size
      && (total + diff > MAX_TOTAL_BYTES
        || (byTask.get(item.taskId) ?? 0) + diff > MAX_TASK_BYTES)
    ) {
      // Keep staged replacements in the rollback snapshot even when their
      // old values came from the optional retry cache.
      await release(
        [...disposableKeys].filter(entry => !previous.has(entry)),
      ).catch(() => {})

      diff = bytes - (sizes.get(key) ?? 0)
    }

    if (
      total + diff > MAX_TOTAL_BYTES
      || (byTask.get(item.taskId) ?? 0) + diff > MAX_TASK_BYTES
    ) {
      item.status = 'unavailable'
      item.error = 'storage'
      continue
    }

    // Keep the pre-batch size for rollback even if this key appears more than once.
    if (!previous.has(key)) {
      previous.set(key, sizes.get(key) ?? 0)
    }

    track(key, bytes)
    values[key] = source
  }

  if (!previous.size) {
    return
  }

  try {
    await browser.storage.session.set(values)

    for (const key of previous.keys()) {
      if (disposable) {
        disposableKeys.add(key)
      } else {
        disposableKeys.delete(key)
      }
    }
  } catch {
    for (const [key, bytes] of previous) {
      track(key, bytes)
    }

    for (const { item } of rows) {
      if (!disposable && previous.has(getSourceKey(item))) {
        item.status = 'unavailable'
        item.error = 'storage'
      }
    }
  }
}

/**
 * Removes session entries before deducting their tracked sizes.
 *
 * @param keys - Session storage keys to remove from the tracked budget.
 */
async function release(keys: string[]) {
  if (!keys.length) {
    return
  }

  await browser.storage.session.remove(keys)

  for (const key of keys) {
    track(key, 0)
  }
}

/**
 * Release sources after their media records are removed or skipped.
 * @param items - Committed rows no longer requiring source URLs.
 */
export async function releaseSessionSources(items: ArchiveMediaRecord[]) {
  if (!items.length) {
    return
  }

  await initialize()
  await release(items.map(getSourceKey))
}

/**
 * Reclaims saved and skipped sources when either budget exceeds half its limit.
 *
 * @param rows - Media records to check for sources that can be released.
 */
export async function pruneSessionSources(rows: ArchiveMediaRecord[]) {
  await initialize()

  if (
    total > MAX_TOTAL_BYTES / 2
    || rows.some(item => (byTask.get(item.taskId) ?? 0) > MAX_TASK_BYTES / 2)
  ) {
    await release(
      rows
        .filter(item => item.status === 'saved' || item.status === 'skipped')
        .map(getSourceKey),
    )
  }
}
/**
 * Deletes all tracked session sources for one task.
 *
 * @param id - Task ID used to match session storage keys.
 */
export async function cleanSources(id: string) {
  await initialize()
  await release(
    [...sizes.keys()].filter(key => key.startsWith(`archive:${id}:`)),
  )
  byTask.delete(id)
}

/**
 * Reads raw requests from both plain entries and entries paired with a preview.
 *
 * @param items - Session source keys to resolve.
 * @returns Requests keyed by session key, with undefined for missing entries.
 */
export async function readSources(items: string[]) {
  const sources = await browser.storage.session.get(items)

  return Object.fromEntries(
    items.map(key => {
      const source: unknown = sources[key]

      return [
        key,
        source && typeof source === 'object' && 'request' in source
          ? source.request
          : source,
      ]
    }),
  )
}

/**
 * Collects valid preview or image URLs by media sort key for the current page.
 *
 * @param items - Media records visible on the current archive page.
 */
export async function readPreviews(items: ArchiveMediaRecord[]) {
  const sources = await browser.storage.session.get(items.map(getSourceKey))
  const previews: Record<string, string> = {}

  for (const item of items) {
    const source: unknown = sources[getSourceKey(item)]

    if (!source || typeof source !== 'object') {
      continue
    }

    const url = normalizeImageUrl(
      'preview' in source
        ? source.preview
        : 'url' in source
          ? source.url
          : undefined,
    )

    if (url) {
      previews[item.sort] = url
    }
  }

  return previews
}
