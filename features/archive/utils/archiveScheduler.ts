import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import {
  ACTIVE_DOWNLOAD_STATES,
  DOWNLOAD_STATES,
  MAX_OUTSTANDING_DOWNLOADS,
} from '~/features/downloads/constants'
import {
  ArchiveFileRecordSchema,
  RelativePathSchema,
} from '~/schemas/archive/model'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import {
  DownloadRequestSchema,
  DownloadRequestsSchema,
} from '~/schemas/download/request'
import { DownloadBatchResultSchema } from '~/schemas/download/response'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import {
  commitMediaChanges,
  finishDownloads,
  listTasks,
  parseMediaRecord,
  readWaitingMedia,
  setMediaStatus,
} from './archiveRepository'
import type { createDownloadManager } from '~/entrypoints/background/downloadManager'
import type { DownloadRecord, DownloadRequest } from '~/features/downloads'
import type { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveDatabase } from '../types'

/**
 * Download manager operations used to reconcile and control archive submissions.
 */
type Queue = Pick<
  ReturnType<typeof createDownloadManager>,
  | 'getArchiveSnapshot'
  | 'acknowledgeArchiveSubmissions'
  | 'enqueueArchive'
  | 'controlArchive'
>
/**
 * Scopes a session source to its task, output identity and post position.
 *
 * @param item - Media record identifying the source in session storage.
 */
export const getSourceKey = (item: ArchiveMediaRecord) =>
  `archive:${item.taskId}:${item.key}:${item.postId}:${item.index}`
/**
 * Identifies queue entries that still count against the transfer limit.
 *
 * @param record - Queue entry to check against the transfer limit.
 */
const isOutstanding = (record: DownloadRecord) =>
  record.state !== undefined && ACTIVE_DOWNLOAD_STATES.includes(record.state)

/**
 * Computes the number of submissions available in one scheduling pass.
 *
 * @param total - Unfinished downloads across the shared queue.
 * @param active - Outstanding archive submissions across tasks.
 * @returns Up to 50 new entries within both the 100-item archive limit and global cap.
 */
export function getAvailableSubmissionCount(total: number, active: number) {
  return Math.max(
    0,
    Math.min(50, 100 - active, MAX_OUTSTANDING_DOWNLOADS - total),
  )
}

/**
 * Applies a terminal queue result to the item and its task counters.
 *
 * @param task - Owner of the byte and status totals.
 * @param item - Queued media record to save, retry or flag for review.
 * @param record - Matching queue receipt, including the final filename if known.
 */
function complete(
  task: ArchiveTask,
  item: ArchiveMediaRecord,
  record: DownloadRecord,
) {
  const path = record.savedPath

  if (
    record.state === DOWNLOAD_STATES.complete
    && record.archiveKey === item.key
    && record.directory === item.directory
    && v.is(RelativePathSchema, path)
    && path === item.directory + record.displayFilename
  ) {
    setMediaStatus(task, item, 'saved')
    const bytes = Math.max(0, record.bytesReceived ?? 0)

    task.bytes += bytes
    item.file = {
      schemaVersion: 1,
      key: item.key,
      path,
      bytes,
      actual: record.imageSize ?? item.actual,
      savedAt: Date.now(),
      nativeId: record.id >= 0 ? record.id : record.savedId,
    }

    return
  }

  item.error = record.error?.replace(/[^\w-]/g, '').slice(0, 80) || record.state

  // Retry transient failures after 2 and 4 seconds, up to three attempts in total.
  if (
    item.attempts < 3
    && record.state === DOWNLOAD_STATES.interrupted
    && [
      'NETWORK_FAILED',
      'NETWORK_TIMEOUT',
      'NETWORK_DISCONNECTED',
      'SERVER_DOWN',
    ].includes(record.error ?? '')
  ) {
    setMediaStatus(task, item, 'waiting')
    item.retryAt = Date.now() + 1000 * 2 ** item.attempts

    return
  }

  // A missing receipt or unusable final path can still correspond to a saved file.
  const uncertain =
    record.state === DOWNLOAD_STATES.missing
    || record.state === DOWNLOAD_STATES.complete
    || record.error === 'START_INTERRUPTED'

  setMediaStatus(
    task,
    item,
    uncertain
      ? 'review'
      : record.error === 'sourceUnavailable'
        ? 'unavailable'
        : 'failed',
  )
}

/**
 * Reconciles queue receipts and rotates new batches among non-local tasks.
 *
 * @param queue - Shared download manager holding archive submissions.
 * @param options - Session source access and scheduling hooks.
 * @param options.read - Retrieves temporary requests by source key.
 * @param options.scheduleArchiveUpdate - Schedules another pass, optionally after a delay in milliseconds.
 * @param options.release - Reclaims session storage after changes are committed.
 * @returns A scheduling pass and controls scoped to a task's outstanding submissions.
 */
export function createArchiveScheduler(
  queue: Queue,
  {
    read,
    scheduleArchiveUpdate,
    release,
  }: {
    read: (keys: string[]) => Promise<Record<string, unknown>>
    scheduleArchiveUpdate: (delay?: number) => void
    release?: (items: ArchiveMediaRecord[]) => Promise<void>
  },
) {
  let last = ''

  async function control(
    db: ArchiveDatabase,
    task: ArchiveTask,
    action:
      | typeof DOWNLOAD_ACTIONS.cancel
      | typeof DOWNLOAD_ACTIONS.pause
      | typeof DOWNLOAD_ACTIONS.resume,
  ) {
    const refs = new Set<string>()

    for (const row of await db.getAllFromIndex('media', 'status', [
      task.id,
      'queued',
    ])) {
      const { submission } = parseMediaRecord(row)

      if (submission) {
        refs.add(submission)
      }
    }

    if (refs.size) {
      await queue.controlArchive(refs, action)
    }
  }

  async function tick(db: ArchiveDatabase) {
    // A progress update changes the task timestamp. Rotate by a stable order to avoid starving older accounts.
    const tasks = (await listTasks(db)).sort(
      (a, b) => a.created - b.created || a.id.localeCompare(b.id),
    )
    const snapshot = await queue.getArchiveSnapshot()
    const records = new Map(
      snapshot.records.flatMap(record =>
        (record.archiveRefs ?? []).map(id => [id, record] as const),
      ),
    )
    // Remove live submissions from this set before acknowledging reconciled receipts.
    const ack = new Set(records.keys())
    const activeKeys = new Set<string>()
    let active = 0
    let isGif = false

    for (const task of tasks) {
      if (task.source === 'local') {
        continue
      }

      const changed: ArchiveMediaRecord[] = []

      if (task.counts.queued) {
        for (const raw of await db.getAllFromIndex('media', 'status', [
          task.id,
          'queued',
        ])) {
          const item = parseMediaRecord(raw)
          const record = records.get(item.submission ?? '')

          if (
            record
            && isOutstanding(record)
            && item.submission
            && task.download !== 'cancelled'
          ) {
            ack.delete(item.submission)
            activeKeys.add(item.key)
            active++

            if (
              record.request.kind === MEDIA_KINDS.animatedGif
              && record.request.type === FILE_JOB_MESSAGES.fileTask
            ) {
              isGif = true
            }

            continue
          }

          if (record && !isOutstanding(record)) {
            complete(task, item, record)
          } else {
            setMediaStatus(
              task,
              item,
              task.download === 'cancelled' ? 'excluded' : 'review',
            )
          }

          changed.push(item)
        }
      }

      if (changed.length) {
        await commitMediaChanges(db, task, changed)
        await release?.(changed)
      }

      if (
        task.download === 'downloading'
        && task.scan === 'completed'
        && !task.counts.queued
        && (!task.counts.waiting
          || (task.retrySort && !(await readWaitingMedia(db, task, 1)).length))
      ) {
        await finishDownloads(db, task)
      }
    }

    if (ack.size) {
      await queue.acknowledgeArchiveSubmissions(ack)
    }

    const available = getAvailableSubmissionCount(snapshot.outstanding, active)

    if (!available) {
      return
    }

    const next =
      (tasks.findIndex(task => task.id === last) + 1)
      % Math.max(tasks.length, 1)

    for (const task of [...tasks.slice(next), ...tasks.slice(0, next)]) {
      if (
        task.source === 'local'
        || task.download !== 'downloading'
        || !task.counts.waiting
      ) {
        continue
      }

      const rows = await readWaitingMedia(db, task, available)

      if (!rows.length) {
        continue
      }

      const sources = await read(rows.map(getSourceKey))
      const requests: DownloadRequest[] = []
      const items: ArchiveMediaRecord[] = []
      const changed: ArchiveMediaRecord[] = []
      const positions = new Set<string>()
      const keys = new Set<string>()

      for (const item of rows) {
        const parsed = v.safeParse(
          DownloadRequestSchema,
          sources[getSourceKey(item)],
        )

        if (activeKeys.has(item.key)) {
          continue
        }

        if (item.retryAt && item.retryAt > Date.now()) {
          setTimeout(scheduleArchiveUpdate, item.retryAt - Date.now())
          continue
        }

        const known = await db.get('files', item.key)

        if (known && task.options.skip && !item.force) {
          item.file = v.parse(ArchiveFileRecordSchema, known)
          setMediaStatus(task, item, 'skipped')
          changed.push(item)
          continue
        }

        if (
          !parsed.success
          || parsed.output.mediaIndex !== item.index
          || parsed.output.postId !== (item.sourcePostId ?? item.postId)
          || (item.format === MEDIA_KINDS.replay
            ? parsed.output.type !== DOWNLOAD_MESSAGES.downloadHls
              || parsed.output.mediaId !== `broadcast-${item.broadcastId}`
            : parsed.output.kind !== item.format)
        ) {
          setMediaStatus(task, item, 'unavailable')
          changed.push(item)
          continue
        }

        const request = parsed.output
        const position = `${request.postId}/${request.mediaIndex}`

        if (
          (isGif
            && request.kind === MEDIA_KINDS.animatedGif
            && task.settings.gifDownloadFormat === 'gif')
          || positions.has(position)
          || keys.has(item.key)
        ) {
          continue
        }

        // A batch shares its force flag and processing path across all requests.
        if (
          items.length
          && (!!items[0]?.force !== !!item.force
            || requests[0]?.kind !== request.kind
            || requests[0]?.type !== request.type)
        ) {
          continue
        }

        positions.add(position)
        keys.add(item.key)
        delete item.retryAt
        setMediaStatus(task, item, 'queued')
        item.submission = crypto.randomUUID()
        item.attempts++
        items.push(item)
        requests.push(request)
        changed.push(item)
      }

      if (!changed.length) {
        continue
      }

      // Persist submission IDs before enqueueing so a later pass can reconcile interrupted calls.
      last = task.id
      await commitMediaChanges(db, task, changed)
      const skipped = changed.filter(item => item.status === 'skipped')

      if (skipped.length) {
        await release?.(skipped)
      }

      if (items.length) {
        const results = await queue
          .enqueueArchive(
            task,
            items,
            v.parse(DownloadRequestsSchema, requests),
          )
          .catch(() => undefined)

        if (!results) {
          // Reconcile durable submissions before making another attempt.
          scheduleArchiveUpdate()

          return
        }

        for (const [index, item] of items.entries()) {
          const parsed = v.safeParse(DownloadBatchResultSchema, results[index])
          const result =
            parsed.success
            && parsed.output.postId === requests[index]?.postId
            && parsed.output.mediaIndex === item.index
              ? parsed.output.result
              : undefined

          if (result?.ok) {
            item.queueId = result.downloadId
            continue
          }

          if (result?.error === 'queueFull') {
            setMediaStatus(task, item, 'waiting')
            continue
          }

          if (result?.error === 'duplicateDownload') {
            setMediaStatus(task, item, 'duplicate')
            continue
          }

          // An immediate start failure may already have a durable queue receipt.
          if (!result) {
            setMediaStatus(task, item, 'review')
          }
        }

        await commitMediaChanges(db, task, items)
      }

      scheduleArchiveUpdate()
      break
    }
  }

  return {
    tick,
    control,
  }
}
