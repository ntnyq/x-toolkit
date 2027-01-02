import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { ArchiveFileRecordSchema } from '~/schemas/archive/model'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import {
  DownloadRequestSchema,
  DownloadRequestsSchema,
} from '~/schemas/download/request'
import { DownloadBatchResultSchema } from '~/schemas/download/response'
import { readQueuedArchiveMedia } from './archiveMediaBatches'
import { reconcileSubmissions } from './archiveReconciliation'
import {
  commitMediaChanges,
  readWaitingMedia,
  setMediaStatus,
} from './archiveRepository'
import type { DownloadRequest } from '~/features/downloads'
import type { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveDatabase, ArchiveQueue } from '../types'

export { getAvailableSubmissionCount } from './archiveReconciliation'

/**
 * Scopes a session source to its task, output identity and post position.
 *
 * @param item - Media record identifying the source in session storage.
 */
export const getSourceKey = (item: ArchiveMediaRecord) =>
  `archive:${item.taskId}:${item.key}:${item.postId}:${item.index}`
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
  queue: ArchiveQueue,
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

    for await (const { submission } of readQueuedArchiveMedia(db, task.id)) {
      if (submission) {
        refs.add(submission)
      }
    }

    if (refs.size) {
      await queue.controlArchive(refs, action)
    }
  }

  /**
   * Admit a single compatible batch in round-robin order.
   * @param db - Archive connection shared with reconciliation.
   */
  async function tick(db: ArchiveDatabase) {
    const { tasks, activeKeys, hasActiveGif, available } =
      await reconcileSubmissions(db, queue, release)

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
          (hasActiveGif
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
