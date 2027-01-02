import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import {
  commitMediaChanges,
  finishDownloads,
  parseMediaRecord,
  readWaitingMedia,
  setMediaStatus,
} from './archiveRepository'
import type {
  ArchiveRequest,
  ArchiveResponse,
} from '~/schemas/archive/messages'
import type { ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveDatabase } from '../types'

/**
 * Claim or acknowledge one file after verifying the local tab and source run.
 * @param db - Serialized archive connection.
 * @param task - Local task bound to the sender.
 * @param request - Validated claim or receipt.
 * @returns A claim result or confirmation of the persisted receipt.
 */
export async function handleLocalDownload(
  db: ArchiveDatabase,
  task: ArchiveTask,
  request: Extract<
    ArchiveRequest,
    { type: typeof ARCHIVE_MESSAGES.claim | typeof ARCHIVE_MESSAGES.saved }
  >,
): Promise<ArchiveResponse> {
  if (request.type === ARCHIVE_MESSAGES.claim) {
    if (
      task.download !== 'downloading'
      || task.checkpoint.fingerprint !== request.fingerprint
      || task.counts.queued
    ) {
      throw new Error('invalid')
    }

    const [raw] = await readWaitingMedia(db, task, 1)

    if (!raw) {
      if (task.scan === 'completed') {
        await finishDownloads(db, task)
      }

      return {
        ok: true,
        items: [],
      }
    }

    const item = parseMediaRecord(raw)
    const saved = await db.get('files', item.key)

    if (saved && task.options.skip && !item.force) {
      item.file = saved
      setMediaStatus(task, item, 'skipped')
      await commitMediaChanges(db, task, [item])

      return {
        ok: true,
        items: [item],
      }
    }

    setMediaStatus(task, item, 'queued')
    item.submission = crypto.randomUUID()
    item.attempts++
    await commitMediaChanges(db, task, [item])

    return {
      ok: true,
      items: [item],
    }
  }

  const item = parseMediaRecord(
    await db.getFromIndex('media', 'submission', request.submission),
  )

  if (item.taskId !== task.id || item.status !== 'queued') {
    throw new Error('invalid')
  }

  const path = request.result?.path

  if (
    request.result
    && path
    && path.slice(0, path.lastIndexOf('/') + 1) === item.directory
  ) {
    item.file = {
      schemaVersion: 1,
      key: item.key,
      savedAt: Date.now(),
      ...request.result,
      path,
    }
    task.bytes += request.result.bytes
    setMediaStatus(task, item, 'saved')
  } else {
    setMediaStatus(
      task,
      item,
      request.result ? 'review' : request.missing ? 'unavailable' : 'failed',
    )
  }

  await commitMediaChanges(db, task, [item])

  return {
    ok: true,
  }
}
