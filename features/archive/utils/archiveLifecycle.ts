import { browser } from '#imports'
import { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { ARCHIVE_TASK_ACTIONS } from '~/schemas/archive/taskActions'
import { resolveSavedFileInfo } from '~/utils/download/savedFile'
import { bindArchiveProfile } from './archiveProfile'
import {
  commitMediaChanges,
  finishScan,
  listTasks,
  parseMediaRecord,
  removeTask,
  saveTask,
  setMediaStatus,
} from './archiveRepository'
import { cleanSources, releaseSessionSources } from './session'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type {
  ArchiveMediaRecord,
  ArchiveSource,
  ArchiveTask,
} from '~/schemas/archive/model'
import type { ArchiveDatabase } from '../types'
import type { createArchiveScheduler } from './archiveScheduler'

/**
 * Identifies sources that collect posts through the official API.
 *
 * @param source - Collection method selected for the archive.
 */
export const isOfficialSource = (source: ArchiveSource) =>
  source === 'timeline' || source === 'search'
/**
 * Checks whether a task needs API pagination and authorization.
 *
 * @param task - Archive task whose source determines the collection method.
 */
export const isApiArchive = (task: ArchiveTask) => isOfficialSource(task.source)
/**
 * Blocks deletion during collection, active downloads or outstanding submissions.
 *
 * @param task - Archive task being checked for outstanding work.
 */
export const isArchiveTaskActive = (task: ArchiveTask) =>
  task.scan === 'scanning'
  || task.download === 'downloading'
  || task.counts.queued > 0

/**
 * Requeues a status group or verifies files against browser download records.
 *
 * @param db - Archive connection for persisting each batch.
 * @param task - Owner of the records and byte totals.
 * @param status - Media state to process.
 * @param mode - Verify existing files or retry failed items. Verification flags missing or unverifiable files for review.
 */
async function resetItems(
  db: ArchiveDatabase,
  task: ArchiveTask,
  status: ArchiveMediaRecord['status'],
  mode: 'verify' | 'retry' = 'retry',
) {
  const rows = await db.getAllFromIndex('media', 'status', [task.id, status])

  for (let offset = 0; offset < rows.length; offset += 50) {
    const items = rows.slice(offset, offset + 50).map(parseMediaRecord)

    for (const item of items) {
      if (mode === 'verify') {
        const id = item.file?.nativeId
        const bytes = item.file?.bytes ?? 0
        const result =
          id === undefined
            ? undefined
            : (await browser.downloads.search({ id }).catch(() => []))[0]

        if (
          result
          && result.byExtensionId === browser.runtime.id
          && result.filename
          && item.file
        ) {
          const { savedPath } = resolveSavedFileInfo(
            item.file.path,
            result.filename,
          )

          if (savedPath === item.file.path) {
            if (result.exists) {
              continue
            }

            item.error = 'missing'
          } else {
            item.error = 'unverified'
          }

          // A later archive may already have replaced this file's receipt.
          const indexed = await db.get('files', item.key)

          if (
            indexed
            && indexed.nativeId === id
            && indexed.path === item.file.path
          ) {
            await db.delete('files', item.key)
          }

          delete item.file
        } else {
          item.error = 'unverified'
        }

        if (item.status === 'saved') {
          task.bytes = Math.max(0, task.bytes - bytes)
        }

        setMediaStatus(task, item, 'review')
      } else {
        setMediaStatus(task, item, 'waiting')
      }
    }

    await commitMediaChanges(db, task, items)
  }
}

/**
 * Dependencies shared by page, local and API archive transitions.
 */
interface ArchiveLifecycleOptions {
  /**
   * Ephemeral API access scoped to a task.
   */
  secrets: Map<string, string>
  /**
   * Requests cancelled when a scan stops.
   */
  fetching: Map<string, AbortController>
  /**
   * Control downloads owned by the current archive.
   */
  scheduler: Pick<ReturnType<typeof createArchiveScheduler>, 'control'>
  /**
   * Request a coalesced scheduler pass.
   */
  scheduleArchiveUpdate: () => void
  /**
   * Report source cleanup failures without losing committed changes.
   */
  warn: (error: unknown) => void
}
/**
 * Apply archive state transitions within the caller's serialized operation.
 * @param options - Download controls and volatile scan state.
 * @returns Scan binding, interruption and task action handlers.
 */
export function createArchiveLifecycle(options: ArchiveLifecycleOptions) {
  const { secrets, fetching, scheduler, scheduleArchiveUpdate, warn } = options

  /**
   * Invalidate late pages and discard credentials before pausing.
   */
  function stop(task: ArchiveTask, reason: ArchiveTask['reason']) {
    fetching.get(task.id)?.abort()
    secrets.delete(task.id)
    task.run = crypto.randomUUID()
    task.reason = reason
    task.scan = 'paused'
  }

  /**
   * Verify the source and bind it to a fresh run before scheduling.
   */
  async function attachArchiveSource(
    db: ArchiveDatabase,
    task: ArchiveTask,
    request: Extract<
      ArchiveRequest,
      { type: typeof ARCHIVE_MESSAGES.create | typeof ARCHIVE_MESSAGES.action }
    >,
    owner: number,
  ) {
    if (task.source === 'local' && task.options.stream) {
      throw new Error('invalid')
    }

    if (
      request.type === ARCHIVE_MESSAGES.action
      && request.action === ARCHIVE_TASK_ACTIONS.refill
      && isApiArchive(task)
    ) {
      const checkpoint = task.checkpoint

      checkpoint.before = checkpoint.upper ?? checkpoint.before
      checkpoint.windows = 0
      delete checkpoint.cursor
      checkpoint.seen = []
    }

    if (task.reason === 'cursor') {
      delete task.checkpoint.cursor
      task.checkpoint.seen = []
    }

    task.run = crypto.randomUUID()
    task.scan = 'scanning'
    task.reason = 'running'

    if (task.source === 'page') {
      await bindArchiveProfile(task, request.tabId ?? task.tabId)

      for (const other of await listTasks(db)) {
        if (
          other.id !== task.id
          && other.source === 'page'
          && other.scan === 'scanning'
          && other.tabId === task.tabId
        ) {
          stop(other, 'closed')
          await saveTask(db, other)
        }
      }
    } else if (task.source === 'local') {
      if (
        !request.fingerprint
        || request.fingerprint !== task.checkpoint.fingerprint
      ) {
        throw new Error('invalid')
      }

      task.tabId = owner
    } else {
      if (!request.access || Date.now() < (task.checkpoint.retryAt ?? 0)) {
        throw new Error('auth')
      }

      if (
        request.type === ARCHIVE_MESSAGES.action
        && task.checkpoint.used >= task.checkpoint.budget
      ) {
        task.checkpoint.budget += request.budget ?? 1
      }

      delete task.checkpoint.retryAt
      secrets.set(task.id, request.access)
      delete task.tabId
    }

    await saveTask(db, task)
    scheduleArchiveUpdate()
  }

  /**
   * Apply a validated task command, preserving source-specific resume rules.
   */
  async function applyTaskAction(
    db: ArchiveDatabase,
    task: ArchiveTask,
    request: Extract<ArchiveRequest, { type: typeof ARCHIVE_MESSAGES.action }>,
    owner: number,
  ) {
    const { action } = request

    if (
      action === ARCHIVE_TASK_ACTIONS.delete
      || action === ARCHIVE_TASK_ACTIONS.deleteAccount
    ) {
      const targets =
        action === ARCHIVE_TASK_ACTIONS.delete
          ? [task]
          : (await listTasks(db)).filter(
              t => t.profile.userId === task.profile.userId,
            )

      if (targets.some(isArchiveTaskActive)) {
        throw new Error('running')
      }

      for (const target of targets) {
        await removeTask(db, target)
        await cleanSources(target.id)
      }

      return
    }

    if (task.scan === 'cancelled') {
      return
    }

    if (
      task.source === 'local'
      && (action === ARCHIVE_TASK_ACTIONS.start
        || action === ARCHIVE_TASK_ACTIONS.retry)
      && (!request.fingerprint
        || request.fingerprint !== task.checkpoint.fingerprint)
    ) {
      throw new Error('invalid')
    }

    if (action === ARCHIVE_TASK_ACTIONS.cancel) {
      stop(task, 'cancelled')
      task.scan = 'cancelled'
      task.download = 'cancelled'
      await saveTask(db, task)
      await scheduler.control(db, task, DOWNLOAD_ACTIONS.cancel)

      if (task.source === 'local') {
        for (const raw of await db.getAllFromIndex('media', 'status', [
          task.id,
          'queued',
        ])) {
          const item = parseMediaRecord(raw)

          setMediaStatus(task, item, 'review')
          await commitMediaChanges(db, task, [item])
        }
      }

      await cleanSources(task.id)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.finish
      && (task.scan === 'scanning' || task.scan === 'paused')
    ) {
      if (task.source !== 'local') {
        stop(task, 'user')
      }

      const removed = await finishScan(db, task, 'user')

      await releaseSessionSources(removed).catch(warn)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.pause
      && task.scan === 'scanning'
    ) {
      stop(task, 'user')
    } else if (
      action === ARCHIVE_TASK_ACTIONS.resume
      || action === ARCHIVE_TASK_ACTIONS.refill
    ) {
      if (
        task.scan !== 'paused'
        && (action !== ARCHIVE_TASK_ACTIONS.refill
          || task.scan !== 'completed'
          || (task.options.scope.mode === 'latest'
            && isArchiveTaskActive(task)))
      ) {
        throw new Error('invalid')
      }

      await attachArchiveSource(db, task, request, owner)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.suspend
      && task.download === 'downloading'
    ) {
      task.download = 'paused'
      await saveTask(db, task)
      await scheduler.control(db, task, DOWNLOAD_ACTIONS.pause)
    } else if (
      action === ARCHIVE_TASK_ACTIONS.start
      || action === ARCHIVE_TASK_ACTIONS.retry
    ) {
      if (task.scan !== 'completed' && !task.options.stream) {
        throw new Error('invalid')
      }

      if (action === ARCHIVE_TASK_ACTIONS.retry) {
        delete task.retrySort
        await resetItems(db, task, 'failed')
        await resetItems(db, task, 'unavailable')
      }

      if (task.source === 'local') {
        task.tabId = owner
      }

      if (task.download === 'paused') {
        await scheduler.control(db, task, DOWNLOAD_ACTIONS.resume)
      }

      task.download = 'downloading'
    } else if (
      action === ARCHIVE_TASK_ACTIONS.check
      && !isArchiveTaskActive(task)
    ) {
      await resetItems(db, task, 'saved', 'verify')
      await resetItems(db, task, 'skipped', 'verify')
    } else {
      throw new Error('invalid')
    }

    await saveTask(db, task)
    scheduleArchiveUpdate()
  }

  return {
    stop,
    attachArchiveSource,
    applyTaskAction,
  }
}
