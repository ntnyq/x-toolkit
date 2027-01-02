import { ARCHIVE_MEDIA_ACTIONS } from '~/schemas/archive/mediaActions'
import {
  commitMediaChanges,
  parseMediaRecord,
  setMediaStatus,
} from './archiveRepository'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import type { ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveDatabase } from '../types'

/**
 * Validate a single selection and persist its status and task totals together.
 * @param db - Current serialized archive connection.
 * @param task - Task owning the selected attachment.
 * @param request - Validated toggle, force or retry command.
 * @param owner - Tab authorized to submit local files.
 */
export async function applyMediaSelection(
  db: ArchiveDatabase,
  task: ArchiveTask,
  request: Extract<ArchiveRequest, { type: typeof ARCHIVE_MESSAGES.select }>,
  owner: number,
) {
  const item = parseMediaRecord(await db.get('media', [task.id, request.sort]))

  if (
    task.scan !== 'completed'
    || task.download === 'downloading'
    || task.download === 'paused'
    || task.counts.queued
  ) {
    throw new Error('invalid')
  }

  if (
    request.action === ARCHIVE_MEDIA_ACTIONS.toggle
    && (item.status === 'waiting' || item.status === 'excluded')
  ) {
    setMediaStatus(
      task,
      item,
      item.status === 'waiting' ? 'excluded' : 'waiting',
    )
  } else if (
    request.action === ARCHIVE_MEDIA_ACTIONS.force
    && ['duplicate', 'skipped', 'review'].includes(item.status)
  ) {
    item.force = true
    delete item.file
    setMediaStatus(task, item, 'waiting')
  } else if (
    request.action === ARCHIVE_MEDIA_ACTIONS.retry
    && ['failed', 'unavailable'].includes(item.status)
  ) {
    setMediaStatus(task, item, 'waiting')
  } else {
    throw new Error('invalid')
  }

  if (request.action !== ARCHIVE_MEDIA_ACTIONS.toggle) {
    if (task.source === 'local') {
      if (
        !request.fingerprint
        || request.fingerprint !== task.checkpoint.fingerprint
      ) {
        throw new Error('invalid')
      }

      task.tabId = owner
    }

    task.retrySort = item.sort
    task.download = 'downloading'
    item.attempts = 0
  } else if (task.download === 'completed') {
    task.download = 'pending'
  }

  await commitMediaChanges(db, task, [item])
}
