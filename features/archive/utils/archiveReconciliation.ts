import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import {
  ACTIVE_DOWNLOAD_STATES,
  DOWNLOAD_STATES,
  MAX_OUTSTANDING_DOWNLOADS,
} from '~/features/downloads/constants'
import { RelativePathSchema } from '~/schemas/archive/model'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { readQueuedArchiveMedia } from './archiveMediaBatches'
import {
  commitMediaChanges,
  finishDownloads,
  listTasks,
  readWaitingMedia,
  setMediaStatus,
} from './archiveRepository'
import type { DownloadRecord } from '~/features/downloads'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveDatabase, ArchiveQueue } from '../types'

/**
 * Identifies queue entries that still count against the transfer limit.
 *
 * @param record - Queue entry to check against the transfer limit.
 */
const isOutstanding = (record: DownloadRecord) =>
  record.state !== undefined && ACTIVE_DOWNLOAD_STATES.includes(record.state)

/**
 * Maximum simultaneous submissions shared by all archive tasks.
 */
const MAX_ACTIVE_ARCHIVE_SUBMISSIONS = 100
/**
 * Maximum new submissions per scheduler tick.
 */
const ARCHIVE_SUBMISSION_BATCH_SIZE = 50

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
    Math.min(
      ARCHIVE_SUBMISSION_BATCH_SIZE,
      MAX_ACTIVE_ARCHIVE_SUBMISSIONS - active,
      MAX_OUTSTANDING_DOWNLOADS - total,
    ),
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
 * Apply durable receipts before calculating capacity for new submissions.
 * @param db - Serialized task and media store.
 * @param queue - Durable submission receipts.
 * @param release - Release temporary sources after commit.
 * @returns Remaining capacity and active output identities for the next batch.
 */
export async function reconcileSubmissions(
  db: ArchiveDatabase,
  queue: Pick<
    ArchiveQueue,
    'getArchiveSnapshot' | 'acknowledgeArchiveSubmissions'
  >,
  release?: (items: ArchiveMediaRecord[]) => Promise<void>,
) {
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
  let hasActiveGif = false

  for (const task of tasks) {
    if (task.source === 'local') {
      continue
    }

    const changed: ArchiveMediaRecord[] = []

    if (task.counts.queued) {
      for await (const item of readQueuedArchiveMedia(db, task.id)) {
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
            hasActiveGif = true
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

  return {
    tasks,
    activeKeys,
    hasActiveGif,
    available,
  }
}
