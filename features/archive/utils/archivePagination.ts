import { finishScan, readTask, saveTask } from './archiveRepository'
import { releaseSessionSources } from './session'
import { advanceCheckpoint, fetchApiPage } from './sources/officialApi'
import type { ArchiveRequest } from '~/schemas/archive/messages'
import type { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import type { ArchiveTask } from '~/schemas/archive/model'
import type { ArchiveDatabase } from '../types'

/**
 * Operations owned by the serialized archive manager.
 */
interface ArchivePaginationOptions {
  /**
   * In-memory API access by task ID.
   */
  secrets: Map<string, string>
  /**
   * Reservations retained through the inter-page delay.
   */
  fetching: Map<string, AbortController>
  /**
   * Reenter the manager queue before committing any response.
   */
  runExclusiveArchiveOperation: (
    operation: (db: ArchiveDatabase) => Promise<void>,
  ) => Promise<void>
  /**
   * Invalidate the current run and release its API access.
   */
  stop: (task: ArchiveTask, reason: ArchiveTask['reason']) => void
  /**
   * Persist selected posts and checkpoint together.
   */
  store: (
    db: ArchiveDatabase,
    task: ArchiveTask,
    posts: Extract<
      ArchiveRequest,
      { type: typeof ARCHIVE_MESSAGES.capturePosts }
    >['posts'],
  ) => Promise<void>
  /**
   * Request a scheduler pass after releasing the reservation.
   */
  scheduleArchiveUpdate: () => void
  /**
   * Report asynchronous storage or cleanup failures.
   */
  warn: (error: unknown) => void
}

/**
 * Reserve page requests without blocking unrelated archive tasks.
 * @param options - State shared with the active manager.
 * @returns Page starter called inside a serialized update.
 */
export function createArchivePagination(options: ArchivePaginationOptions) {
  const {
    secrets,
    fetching,
    runExclusiveArchiveOperation,
    stop,
    store,
    scheduleArchiveUpdate,
    warn,
  } = options

  /**
   * Reserve a request and keep the task out of subsequent ticks until the next page is due.
   * @param db - Archive database for the serialized budget update.
   * @param task - Current API scan with a validated checkpoint.
   */
  async function requestPage(db: ArchiveDatabase, task: ArchiveTask) {
    const { id, run, checkpoint: cp } = task
    const access = secrets.get(id)

    if (!access || cp.used >= cp.budget || cp.before <= cp.after) {
      stop(
        task,
        access ? (cp.used >= cp.budget ? 'budget' : 'invalid') : 'auth',
      )
      await saveTask(db, task)

      return
    }

    cp.upper ??= cp.before
    // Persist the request charge before starting I/O so an interrupted fetch still counts.
    cp.used++
    await saveTask(db, task)
    const controller = new AbortController()

    fetching.set(id, controller)
    // Cancel an API page request after 25 seconds.
    const timeout = setTimeout(() => controller.abort(), 25000)

    let hasNextPage = false

    fetchApiPage(task, access, controller.signal)
      .then(result =>
        runExclusiveArchiveOperation(async current => {
          const live = await readTask(current, id)

          // A pause or rebind can invalidate this response while the request is in flight.
          if (live.run !== run || live.scan !== 'scanning') {
            return
          }

          if ('reason' in result) {
            stop(live, result.reason)
            live.checkpoint.retryAt = result.retryAt
            await saveTask(current, live)

            return
          }

          const reason = await advanceCheckpoint(live, result.next)

          if (reason === 'cursor') {
            stop(live, reason)
          }

          await store(current, live, result.posts)

          const scope = live.options.scope
          const reached =
            (scope.mode === 'latest' && live.checkpoint.selected >= scope.limit)
            || (live.source === 'timeline' && live.checkpoint.position >= 3200)

          if (reason === 'end' || reached) {
            secrets.delete(id)
            const removed = await finishScan(
              current,
              live,
              reached ? 'limit' : reason,
            )

            await releaseSessionSources(removed).catch(warn)
          } else {
            hasNextPage = live.scan === 'scanning'
          }
        }),
      )
      .catch(() =>
        runExclusiveArchiveOperation(async current => {
          const live = await readTask(current, id)

          if (live.run === run && live.scan === 'scanning') {
            stop(live, 'network')
            await saveTask(current, live)
          }
        }),
      )
      .catch(warn)
      .finally(() => {
        clearTimeout(timeout)
        // Keep this task reserved across unrelated queue ticks. Other tasks
        // can still run during the half-second delay between API pages.
        const release = () => {
          fetching.delete(id)
          scheduleArchiveUpdate()
        }

        if (hasNextPage) {
          setTimeout(release, 500)
        } else {
          release()
        }
      })
  }

  return requestPage
}
