import { browser } from '#imports'
import {
  BATCH_ACTIONS,
  UNFOLLOW_JOB_KEY,
} from '~/features/relationships/constants/batch'
import {
  UNFOLLOW_OUTCOMES,
  UNFOLLOW_RESULTS,
} from '~/features/relationships/constants/following'
import {
  readSnapshots,
  removeBatch,
  saveBatch,
} from '~/features/relationships/services/followingStore'
import {
  canUnfollow,
  getRetryableUnfollows,
  runUnfollow,
} from '~/features/relationships/services/runUnfollow'
import type * as v from 'valibot'
import type {
  BatchCheckpoint,
  ControlBatchSchema,
  UnfollowJob,
} from '~/features/relationships/schemas/batch'

/**
 * Reserve one confirmation across browser sessions. Restoring publishes a paused
 * view only, leaving the worker free to sleep until the user resumes.
 * @param checkpoint - Immutable confirmation and durable prefix of outcomes.
 * @param restored - Whether the queue was loaded after worker startup.
 * @param finish - Release the shared slot and optionally start the account-bound sync.
 * @returns Confirmation acknowledgement and controls scoped to the batch.
 */
export function createUnfollowBatch(
  checkpoint: BatchCheckpoint,
  restored: boolean,
  finish: (sync: boolean) => void,
) {
  const { id, command, outcomes } = checkpoint
  const { viewer, targets, preferences } = command
  const controller = new AbortController()
  const job: UnfollowJob = {
    id,
    viewer,
    targets,
    outcomes: [...outcomes],
    countdown: 0,
    isPaused: restored,
    isRestored: restored,
    isLimited: restored && outcomes.at(-1) === UNFOLLOW_RESULTS.limited,
    isCancelling: false,
    isFinished: false,
    stopped: false,
  }
  let pending = Promise.resolve()
  // Restored and interrupted queues have no running loop or heartbeat.
  let isIdle = restored
  // Serialize immutable updates so an old countdown cannot overwrite a pause.
  const publish = () => {
    const value = { ...job, outcomes: [...job.outcomes] }

    pending = pending
      .then(() => browser.storage.session.set({ [UNFOLLOW_JOB_KEY]: value }))
      .catch(() => {
        controller.abort()
        job.stopped = true
      })

    return pending
  }

  /**
   * Recheck snapshot identity both on restoration and on an explicit resume.
   * @returns The reviewed account if the original snapshot still exists.
   */
  async function readAccount() {
    const account = (await readSnapshots()).find(
      item => item.viewerId === viewer.viewerId,
    )

    if (
      !account
      || account.at !== command.at
      || account.handle !== viewer.handle
    ) {
      throw new Error('Snapshot changed')
    }

    return account
  }

  /**
   * Remove the checkpoint before releasing the slot for another operation.
   * @param completed - Whether all targets finished normally in this worker.
   */
  async function close(completed: boolean) {
    job.isFinished = true
    job.stopped = !completed || controller.signal.aborted

    try {
      await removeBatch(id)
    } catch {
      job.stopped = true
    }

    await publish()
    finish(
      preferences.autoSync
        && !job.stopped
        && job.outcomes.includes(UNFOLLOW_RESULTS.success),
    )
  }

  /**
   * Recheck uncertain writes in their original slots before starting untouched profiles. The runner also checks eligibility again
   * under the write lock before each submission.
   */
  async function execute() {
    // Request an extension API every 20 seconds during long pauses and inter-profile waits.
    const heartbeat = setInterval(() => {
      browser.runtime.getPlatformInfo().catch(() => controller.abort())
    }, 20_000)
    let result: Awaited<ReturnType<typeof runUnfollow>> = false

    try {
      const account = await readAccount()

      const recheckIds = new Set(
        targets
          .filter(
            (_, index) => job.outcomes[index] === UNFOLLOW_OUTCOMES.unconfirmed,
          )
          .map(target => target.id),
      )

      // Freeze the remaining identities once. New history entries must not rejoin this run.
      const remaining = targets.filter(
        (target, index) =>
          index >= job.outcomes.length || recheckIds.has(target.id),
      )

      while (remaining.length && !controller.signal.aborted) {
        const batch = remaining.splice(0, preferences.limit)

        result = await runUnfollow(
          account,
          batch,
          controller.signal,
          () => job.isPaused,
          entry => {
            job.outcomes[targets.findIndex(target => target.id === entry.id)] =
              entry.outcome
            checkpoint.nextAllowedAt =
              Date.now() + preferences.intervalSeconds * 1000
            publish()
          },
          {
            batchId: id,
            recheckIds,
            historyRetry: !!command.retryTokens,
            hasMore: remaining.length > 0,
            nextAllowedAt: checkpoint.nextAllowedAt,
            preferences,
            onCountdown(seconds) {
              if (job.countdown !== seconds) {
                job.countdown = seconds
                publish()
              }
            },
            onLimited() {
              job.isLimited = true
              job.isPaused = true
              publish()
            },
          },
        )

        if (result !== true) {
          break
        }
      }
    } catch {
      result = false
    } finally {
      clearInterval(heartbeat)
    }

    // Each submission has already advanced the durable cursor. A pre-submit
    // timeout leaves the same target at its head, even across worker restarts.
    if (
      typeof result === 'string'
      && !controller.signal.aborted
      && (job.outcomes.length < targets.length
        || job.outcomes.includes(UNFOLLOW_OUTCOMES.unconfirmed))
    ) {
      isIdle = true
      job.isPaused = true
      job.pauseReason = result
      job.countdown = 0
      await publish()

      return
    }

    await close(result === true)
  }

  /**
   * Acknowledge a new confirmation only after IndexedDB has committed it.
   * @returns Whether a running or resumable batch was established.
   */
  async function initialize() {
    try {
      const account = await readAccount()

      if (!restored) {
        const { retryTokens } = command

        if (retryTokens) {
          // A stale settings tab cannot replay a record superseded by another attempt.
          const retries = new Map(
            getRetryableUnfollows(account).map(item => [item.token, item]),
          )

          if (
            (command.retryAll && retries.size !== targets.length)
            || retryTokens.length !== targets.length
            || retryTokens.some((token, index) => {
              const item = retries.get(token)

              return (
                !item
                || item.id !== targets[index]?.id
                || item.handle !== targets[index]?.handle
              )
            })
          ) {
            throw new Error('Stale unfollow retry')
          }
        } else if (
          targets.some(target => !canUnfollow(account, account, target))
        ) {
          throw new Error('Invalid selection')
        }

        await saveBatch(checkpoint)
      }

      if (
        job.outcomes.length === targets.length
        && !job.outcomes.includes(UNFOLLOW_OUTCOMES.unconfirmed)
      ) {
        // Only resolved outcomes can close a restored queue.
        await close(false)

        return false
      }

      await publish()

      if (!restored) {
        execute()
      }

      return true
    } catch {
      await close(false)

      return false
    }
  }

  const ready = initialize()

  /**
   * Only a manual resume starts a new loop after recovery or interruption.
   * @param request - User action scoped to this confirmation.
   * @returns Whether the current queue accepted the command.
   */
  async function control(request: v.InferOutput<typeof ControlBatchSchema>) {
    if (
      request.id !== job.id
      || !(await ready)
      || job.isFinished
      || job.isCancelling
    ) {
      return false
    }

    if (request.action === BATCH_ACTIONS.cancel) {
      job.isCancelling = true
      controller.abort()

      if (isIdle) {
        await close(false)
      } else {
        await Promise.all([publish(), removeBatch(id)])
      }

      return true
    }

    job.isPaused = request.action === BATCH_ACTIONS.pause

    if (!job.isPaused) {
      job.isLimited = false
      job.pauseReason = undefined

      if (isIdle) {
        isIdle = false
        job.isRestored = false
        execute()
      }
    }

    await publish()

    return true
  }

  return {
    ready,
    control,
  }
}
