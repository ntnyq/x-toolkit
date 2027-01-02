import { browser } from '#imports'
import { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { ARCHIVE_TASK_ACTIONS } from '~/schemas/archive/taskActions'
import { processArchiveMediaByStatus } from './archiveMediaBatches'
import { bindArchiveProfile, readTabProfile } from './archiveProfile'
import {
  finishScan,
  listTasks,
  removeTask,
  saveTask,
} from './archiveRepository'
import { cleanSources, releaseSessionSources } from './session'
import { extractProfileHandleFromUrl } from './sources/pageCapture'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type { ArchiveSource, ArchiveTask } from '~/schemas/archive/model'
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
const isArchiveTaskActive = (task: ArchiveTask) =>
  task.scan === 'scanning'
  || task.download === 'downloading'
  || task.counts.queued > 0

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
        await processArchiveMediaByStatus(db, task, 'queued', 'cancel')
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
        await processArchiveMediaByStatus(db, task, 'failed')
        await processArchiveMediaByStatus(db, task, 'unavailable')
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
      await processArchiveMediaByStatus(db, task, 'saved', 'verify')
      await processArchiveMediaByStatus(db, task, 'skipped', 'verify')
    } else {
      throw new Error('invalid')
    }

    await saveTask(db, task)
    scheduleArchiveUpdate()
  }

  /**
   * Pause disconnected sources while preserving already submitted files for verification.
   * @param db - Connection held by the serialized dispatcher.
   * @param tabId - Disconnected tab, omitted for startup recovery.
   * @param route - Updated URL when a tab navigated.
   */
  async function pauseSources(
    db: ArchiveDatabase,
    tabId?: number,
    route?: string,
  ) {
    for (const task of await listTasks(db)) {
      if (isApiArchive(task) || (tabId !== undefined && task.tabId !== tabId)) {
        continue
      }

      if (task.source === 'page' && task.scan === 'scanning') {
        if (
          route
          && extractProfileHandleFromUrl(route)
            === task.profile.author.toLowerCase()
        ) {
          continue
        }

        if (
          tabId === undefined
          && (await readTabProfile(task.tabId))?.userId === task.profile.userId
        ) {
          continue
        }

        stop(task, 'closed')
      } else if (task.source === 'local' && isArchiveTaskActive(task)) {
        if (
          tabId === undefined
          && task.tabId !== undefined
          && (await browser.tabs.get(task.tabId).catch(() => undefined))?.url
            === browser.runtime.getURL('/archive.html')
        ) {
          continue
        }

        if (task.scan === 'scanning') {
          stop(task, 'closed')
        }

        if (task.download === 'downloading') {
          task.download = 'paused'
        }

        // A disconnected local tab may have saved the file before reporting the result.
        await processArchiveMediaByStatus(db, task, 'queued', 'cancel')
      } else {
        continue
      }

      await saveTask(db, task)
    }
  }

  return {
    pauseSources,
    stop,
    attachArchiveSource,
    applyTaskAction,
  }
}
