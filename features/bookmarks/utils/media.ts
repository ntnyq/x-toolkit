import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_KINDS } from '~/constants/media'
import {
  ACTIVE_DOWNLOAD_STATES,
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
  MAX_DOWNLOAD_BATCH_SIZE,
} from '~/features/downloads/constants'
import { downloadRecords } from '~/features/downloads/utils/downloadRecords'
import {
  createImageDownloadRequest,
  createVideoDownloadRequest,
} from '~/features/downloads/utils/requests'
import { buildFilename } from '~/features/preferences/utils/filename'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { DownloadBatchResultSchema } from '~/schemas/download/response'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { normalizeMediaId } from '~/utils/video/identity'
import { selectPreferredVariant } from '~/utils/video/variants'
import {
  getRange,
  notifyLibraryChange,
  openLibrary,
  withAccountLock,
} from './repository'
import type { DownloadPreferences } from '~/features/preferences'
import type {
  Account,
  Observation,
  StoredBookmark,
} from '~/schemas/bookmarks/model'
import type { MediaLink } from '../types'

/**
 * Bound structured clones and active lookups in a library refresh.
 */
const LINK_BATCH_SIZE = 256

/**
 * Link the negative queue ID and native replacement to one stable start time.
 * @param viewer - Account prefix for every receipt.
 * @param current - During polling, refresh only active receipts from this snapshot.
 * @param options - Restrict detail reads or consume completed receipts without retaining them.
 * @param options.postId - Load only the requested post for the detail drawer.
 * @param options.keep - Aggregate a receipt and indicate whether to retain its details.
 * @returns Updated receipts, preserving the snapshot when no display field changed.
 */
export async function readLinks(
  viewer: string,
  current?: MediaLink[],
  options?: { postId?: string; keep?: (link: MediaLink) => boolean },
) {
  const db = await openLibrary()
  const records = await downloadRecords.getValue()
  const recordByTask = new Map<string, (typeof records)[number]>()

  for (const record of records) {
    for (const id of [record.id, record.queueId]) {
      if (id === undefined) {
        continue
      }

      const key = `${id}:${record.startedAt}`

      if (!recordByTask.has(key)) {
        recordByTask.set(key, record)
      }
    }
  }

  const tx = db.transaction('links', 'readwrite')
  const links: MediaLink[] = []

  async function reconcile(batch: MediaLink[]) {
    for (const link of batch) {
      if (link.state === DOWNLOAD_STATES.complete) {
        continue
      }

      const record = recordByTask.get(`${link.id}:${link.startedAt}`)
      const state = record?.state ?? DOWNLOAD_STATES.missing

      if (link.state !== state) {
        link.state = state
        link.filename =
          record?.displayFilename ?? record?.filename ?? link.filename
        await tx.store.put(link, [viewer, link.postId, link.key])
      }

      if (
        record?.progress?.phase === DOWNLOAD_PHASES.permission
        && record.request.type === FILE_JOB_MESSAGES.fileTask
        && record.request.kind === MEDIA_KINDS.photo
      ) {
        link.needsImagePermission = true
      }
    }

    for (const link of batch) {
      if (!options?.keep || options.keep(link)) {
        links.push(link)
      }
    }
  }

  if (current) {
    const active = current.filter(link =>
      ACTIVE_DOWNLOAD_STATES.includes(link.state),
    )

    for (let start = 0; start < active.length; start += LINK_BATCH_SIZE) {
      const batch = await Promise.all(
        active
          .slice(start, start + LINK_BATCH_SIZE)
          .map(link => tx.store.get([viewer, link.postId, link.key])),
      )

      await reconcile(batch.filter(link => link !== undefined))
    }
  } else {
    const prefix = options?.postId ? [viewer, options.postId] : [viewer]
    let range = getRange(...prefix)

    for (;;) {
      const batch = await tx.store.getAll(range, LINK_BATCH_SIZE)

      await reconcile(batch)

      if (batch.length < LINK_BATCH_SIZE) {
        break
      }

      const last = batch.at(-1)!

      range = IDBKeyRange.bound(
        [viewer, last.postId, last.key],
        [...prefix, []],
        true,
      )
    }
  }

  await tx.done

  if (!current) {
    return links
  }

  let index = 0
  let hasChanged = false
  const next = current.flatMap(link => {
    if (!ACTIVE_DOWNLOAD_STATES.includes(link.state)) {
      return link
    }

    const updated = links[index]

    if (
      !updated
      || link.key !== updated.key
      || link.postId !== updated.postId
    ) {
      hasChanged = true

      return []
    }

    index++

    if (
      link.state === updated.state
      && link.id === updated.id
      && link.index === updated.index
      && link.startedAt === updated.startedAt
      && link.filename === updated.filename
      && link.needsImagePermission === updated.needsImagePermission
    ) {
      return link
    }

    hasChanged = true

    return updated
  })

  return hasChanged ? next : current
}

/**
 * Read only candidates whose short lifetime has not elapsed.
 */
export async function readSources(viewer: string, rows: StoredBookmark[]) {
  const db = await openLibrary()
  const sources = new Map<string, Observation['media']>()
  const store = db.transaction('sources').store

  await Promise.all(
    rows
      .filter(row => (row.expires ?? 0) > Date.now())
      .map(async row => {
        const item = await store.get([viewer, row.id])

        if (item && item.expires > Date.now()) {
          sources.set(row.id, item.media)
        }
      }),
  )

  return sources
}

/**
 * Plan one output per stable identity and retain every owning bookmark for progress.
 */
export function planMedia(
  rows: StoredBookmark[],
  sources: Map<string, Observation['media']>,
  links: MediaLink[],
  preferences: DownloadPreferences,
) {
  const states = new Map(links.map(link => [link.key, link]))
  const now = Date.now()
  const outputs = rows.flatMap(row =>
    row.media.map((item, i) => {
      const index = i + 1
      const media = sources.get(row.id) ?? []
      const candidate = (row.expires ?? 0) > now ? media[i] : undefined
      const format =
        item.kind === MEDIA_KINDS.animatedGif
          ? preferences.gifDownloadFormat
          : item.kind === MEDIA_KINDS.photo
            ? 'jpg'
            : 'mp4'
      const key = `${item.kind}:${item.id ?? `${item.source}-${index}`}:${format}`
      const post = { ...row, text: '', media }
      const variant =
        candidate
        && selectPreferredVariant(candidate.variants, preferences.quality)
      const trusted =
        candidate
        && !item.manual
        && candidate.unavailableReason === undefined
        && item.id === normalizeMediaId(candidate.id)
        && item.kind === (candidate.kind ?? MEDIA_KINDS.video)
        && item.source === (candidate.sourcePostId ?? row.originalId ?? row.id)
      const request = trusted
        ? item.kind === MEDIA_KINDS.photo
          ? createImageDownloadRequest(post, index)
          : variant
            ? createVideoDownloadRequest(post, index, variant)
            : undefined
        : undefined
      const link = states.get(key)
      const filename = request
        ? buildFilename(request, preferences.filenameTemplate, {
            extension: format,
          })
        : item.filename

      return {
        key,
        index,
        postId: row.id,
        kind: item.kind,
        request,
        filename,
        link,
        expires: row.expires,
        manual: item.manual,
      }
    }),
  )
  const unique = new Map<string, (typeof outputs)[number]>()

  for (const output of outputs) {
    if (!unique.get(output.key)?.request) {
      unique.set(output.key, output)
    }
  }

  return {
    outputs,
    items: [...unique.values()],
  }
}

/**
 * Submit only the currently confirmed slice. History attribution remains account-scoped.
 * @param account - Account revision used to prepare the preview.
 * @param plan - Unique downloads and their source posts.
 * @param keys - Confirmed outputs in submission order.
 * @param gifDownloadFormat - Format selected for this batch.
 * @param force - Allow explicit resubmission of previously saved media.
 * @returns Failed keys and counts of skipped and submitted outputs.
 */
export async function submitBatch(
  account: Account,
  plan: ReturnType<typeof planMedia>,
  keys: string[],
  gifDownloadFormat: DownloadPreferences['gifDownloadFormat'],
  force: boolean,
) {
  return withAccountLock(account.viewerId, async () => {
    const db = await openLibrary()

    if (
      (await db.get('accounts', account.viewerId))?.revision
      !== account.revision
    ) {
      throw new Error('changed')
    }

    const slice = new Set(keys.slice(0, MAX_DOWNLOAD_BATCH_SIZE))
    const batch = plan.items.filter(item => slice.has(item.key))
    const requests = batch.flatMap(item =>
      item.request && (item.expires ?? 0) > Date.now() ? item.request : [],
    )

    if (requests.length !== slice.size || !requests.length) {
      throw new Error('changed')
    }

    const results = v.parse(
      v.array(DownloadBatchResultSchema),
      await browser.runtime.sendMessage({
        type: BOOKMARK_MESSAGES.bookmarkDownload,
        requests,
        gifDownloadFormat,
        force,
      }),
    )
    const records = await downloadRecords.getValue()
    // Keep the first matching reply and record, including a queue ID replaced by a native ID.
    const replies = new Map<string, (typeof results)[number]['result']>()

    for (const { postId, mediaIndex, result } of results) {
      const key = `${postId}:${mediaIndex}`

      if (!replies.has(key)) {
        replies.set(key, result)
      }
    }

    const byId = new Map<number, (typeof records)[number]>()

    for (const record of records) {
      for (const id of [record.id, record.queueId]) {
        if (id !== undefined && !byId.has(id)) {
          byId.set(id, record)
        }
      }
    }

    // One transfer may belong to several posts, even across the preview's page boundary.
    const outputsByKey = new Map<string, typeof plan.outputs>()

    for (const output of plan.outputs) {
      if (!slice.has(output.key)) {
        continue
      }

      const group = outputsByKey.get(output.key) ?? []

      group.push(output)
      outputsByKey.set(output.key, group)
    }

    const tx = db.transaction('links', 'readwrite')
    const failed: string[] = []
    let skipped = 0

    for (const item of batch) {
      const reply = replies.get(`${item.postId}:${item.index}`)

      if (reply && !reply.ok && reply.error === 'duplicateDownload') {
        skipped++
        continue
      }

      const record = reply?.ok && byId.get(reply.downloadId)

      if (!record || !record.startedAt) {
        failed.push(item.key)
        continue
      }

      for (const { postId, index, key } of outputsByKey.get(item.key) ?? []) {
        await tx.store.put(
          {
            postId,
            index,
            key,
            id: record.queueId ?? record.id,
            startedAt: record.startedAt,
            state: record.state ?? DOWNLOAD_STATES.queued,
            filename: record.displayFilename ?? record.filename,
          },
          [account.viewerId, postId, key],
        )
      }
    }

    await tx.done
    const submitted = batch.length - skipped - failed.length

    if (submitted) {
      notifyLibraryChange()
    }

    return {
      failed,
      skipped,
      submitted,
    }
  })
}
