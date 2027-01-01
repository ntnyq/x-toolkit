import * as v from 'valibot'
import { browser } from '#imports'
import { UNFOLLOW_JOB_KEY } from '~/features/relationships/constants/batch'
import {
  FOLLOWING_JOB_KEY,
  SYNC_STATES,
} from '~/features/relationships/constants/job'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import {
  FOLLOWING_WRITE_LOCK,
  SYNC_FRAGMENT,
} from '~/features/relationships/constants/sync'
import {
  ControlBatchSchema,
  isValidBatchSize,
  StartBatchSchema,
  UnfollowJobSchema,
} from '~/features/relationships/schemas/batch'
import { FollowingJobSchema } from '~/features/relationships/schemas/job'
import { SyncPreferencesSchema } from '~/features/relationships/schemas/syncPreferences'
import {
  readBatch,
  readSyncPages,
  readSyncProgress,
  removeSyncProgress,
  saveSyncProgress,
  updateSnapshot,
} from '~/features/relationships/services/followingStore'
import {
  isCurrentSyncTab,
  runFollowing,
  SyncInterruptedError,
  SyncTabClosedError,
} from '~/features/relationships/services/runFollowing'
import { UserIdSchema } from '~/schemas/shared/identity'
import { isOptionsUrl } from '~/utils/extension/sender'
import { isRecord } from '~/utils/isRecord'
import { logger } from '~/utils/logger'
import { createUnfollowBatch } from './unfollow'
import type { BatchCheckpoint } from '~/features/relationships/schemas/batch'
import type { FollowingJob } from '~/features/relationships/schemas/job'
import type { SyncPreferences } from '~/features/relationships/schemas/syncPreferences'
import type { Sender } from './historyTabs'

/**
 * The toolbar can read or control jobs, never confirm a new target list.
 */
const POPUP_COMMANDS = new Set<string>([
  RELATIONSHIP_MESSAGES.pauseSync,
  RELATIONSHIP_MESSAGES.stopSync,
  RELATIONSHIP_MESSAGES.resumeSync,
  RELATIONSHIP_MESSAGES.controlBatch,
  RELATIONSHIP_MESSAGES.restoreBatch,
])

/**
 * Only settings can provide a policy or constrain a post-batch scan.
 */
const CommandSchema = v.variant('type', [
  v.strictObject({ type: v.literal(RELATIONSHIP_MESSAGES.restoreBatch) }),
  v.strictObject({
    type: v.literal(RELATIONSHIP_MESSAGES.pauseSync),
    id: FollowingJobSchema.entries.id,
  }),
  v.strictObject({
    type: v.literal(RELATIONSHIP_MESSAGES.resumeSync),
    id: FollowingJobSchema.entries.id,
  }),
  StartBatchSchema,
  ControlBatchSchema,
  v.strictObject({
    type: v.literal(RELATIONSHIP_MESSAGES.startSync),
    preferences: SyncPreferencesSchema,
    expectedId: v.optional(UserIdSchema),
  }),
  v.strictObject({
    type: v.literal(RELATIONSHIP_MESSAGES.stopSync),
    id: v.pipe(v.string(), v.uuid()),
  }),
])

/**
 * Keep background routing aligned with the commands validated by this manager.
 */
export const RELATIONSHIP_JOB_TYPES = new Set<string>(
  CommandSchema.options.map(option => option.entries.type.literal),
)

/**
 * Verify a same-session tab immediately before reusing or closing it.
 * @param stage - Last observed sync document, absent after a browser restart.
 * @returns The tab ID only if its top-level document still owns the scan.
 */
async function findSyncTab(stage: FollowingJob['stage']) {
  if (stage) {
    // Tab IDs are session-scoped. Never navigate an unrelated or replaced tab.
    const tab = await browser.tabs.get(stage.tabId).catch(() => undefined)

    if (
      tab
      && !tab.incognito
      && !tab.pendingUrl
      && (!tab.url || tab.url === `https://x.com${stage.path}${SYNC_FRAGMENT}`)
      && (await isCurrentSyncTab(stage.tabId, stage.path))
    ) {
      return stage.tabId
    }
  }
}

/**
 * Serialize scans and unfollow batches across all extension pages. Interrupted tasks wait for explicit user action.
 * @returns A handler for validated extension-page commands.
 */
export function createFollowingManager() {
  let batch: ReturnType<typeof createUnfollowBatch> | undefined
  let paused: FollowingJob | undefined
  let active:
    | {
        job: FollowingJob
        controller: AbortController
        committing: boolean
        onStop?: (state: FollowingJob['state']) => void
      }
    | undefined

  /**
   * Reserve the slot before the first asynchronous operation.
   * @param job - New or interrupted session.
   * @param restored - Load the durable prefix after an explicit resume.
   * @param onStart - Acknowledge a new job after both initial writes.
   */
  async function runFollowingJob(
    job: FollowingJob,
    restored = false,
    onStart?: (ok: boolean) => void,
  ) {
    const controller = new AbortController()
    const task: NonNullable<typeof active> = {
      job,
      controller,
      committing: false,
    }

    active = task
    let pending = Promise.resolve()
    let hasStorageError = false
    // Serialize updates so delayed writes cannot resurrect a finished job.
    const persistJobProgress = () => {
      const value = { ...job }

      pending = pending
        .then(() => browser.storage.session.set({ [FOLLOWING_JOB_KEY]: value }))
        .catch(() => {
          hasStorageError = true
          controller.abort()
        })

      return pending
    }

    try {
      const stage = job.stage
      const original = { ...job }

      job.state = SYNC_STATES.running
      job.pauseReason = undefined
      job.startedAt = Date.now() - (job.elapsedMs ?? 0)
      job.stage = undefined
      const checkpoint = restored
        ? { job: original, pages: await readSyncPages(job.id) }
        : undefined

      const recoveryTabId = await findSyncTab(stage)

      if (!restored) {
        await saveSyncProgress(job)
      }

      await persistJobProgress()
      onStart?.(!hasStorageError)
      controller.signal.throwIfAborted()
      const result = await runFollowing({
        signal: controller.signal,
        onProgress(count, total) {
          job.count = count
          job.total = total
          persistJobProgress()
        },
        preferences: job.preferences,
        onStage({ viewer, ...next }) {
          job.stage = next

          if (viewer) {
            if (
              (job.expectedId && job.expectedId !== viewer.viewerId)
              || (job.viewer && job.viewer.viewerId !== viewer.viewerId)
            ) {
              throw new Error('Viewer changed')
            }

            job.viewer = viewer
          }

          persistJobProgress()
        },
        recoveryTabId,
        checkpoint,
        async save(count, total, pages) {
          controller.signal.throwIfAborted()
          await saveSyncProgress({ ...job, count, total }, pages)
        },
      })

      // Pause and cancellation remain available until the snapshot transaction starts.
      await pending
      controller.signal.throwIfAborted()
      await navigator.locks.request(
        FOLLOWING_WRITE_LOCK,
        { signal: controller.signal },
        async () => {
          controller.signal.throwIfAborted()
          task.committing = true
          await updateSnapshot(result.viewerId, result)
        },
      )
      job.state = SYNC_STATES.completed
    } catch (error) {
      onStart?.(false)

      if (controller.signal.aborted && !hasStorageError) {
        job.state =
          controller.signal.reason === SYNC_STATES.paused
            ? SYNC_STATES.paused
            : SYNC_STATES.cancelled
      } else if (error instanceof SyncInterruptedError && !hasStorageError) {
        job.state = SYNC_STATES.paused
        job.pauseReason = error.reason
      } else {
        job.state =
          error instanceof SyncTabClosedError
            ? SYNC_STATES.closed
            : SYNC_STATES.failed
      }
    } finally {
      try {
        await pending

        if (
          job.state === SYNC_STATES.paused
          || (job.state === SYNC_STATES.closed && job.count > 0)
        ) {
          // A retained tab will be verified again before reuse in this session.
          if (job.state === SYNC_STATES.closed || job.preferences.autoClose) {
            job.stage = undefined
          }

          job.state = SYNC_STATES.paused
          job.elapsedMs = Math.max(0, Date.now() - job.startedAt)

          // Accepted pages are already durable. Only refresh the timer and state.
          try {
            await saveSyncProgress(job)
          } catch {
            logger.warn('Could not update paused sync metadata')
          }

          paused = job
        } else {
          await removeSyncProgress(job.id).catch(() => {
            logger.warn('Could not remove following checkpoint')
            job.state = SYNC_STATES.failed
          })
        }

        await browser.storage.session
          .set({ [FOLLOWING_JOB_KEY]: job })
          .catch(() =>
            browser.storage.session
              .remove(FOLLOWING_JOB_KEY)
              .catch(() => undefined),
          )
      } finally {
        task.onStop?.(job.state)
        active = undefined
      }
    }
  }

  /**
   * Manual and post-batch syncs share the same slot and worker recovery.
   * @param preferences - Policy frozen at confirmation.
   * @param expectedId - Account required after a successful batch.
   * @returns Job identifier or an initial storage failure.
   */
  function startSync(preferences: SyncPreferences, expectedId?: string) {
    const jobId = crypto.randomUUID()

    return new Promise<
      { ok: true; jobId: string } | { ok: false; error: 'storage' }
    >(resolve => {
      runFollowingJob(
        {
          id: jobId,
          state: SYNC_STATES.running,
          startedAt: Date.now(),
          count: 0,
          total: 0,
          preferences,
          expectedId,
        },
        false,
        ok =>
          resolve(ok ? { ok: true, jobId } : { ok: false, error: 'storage' }),
      )
    })
  }

  /**
   * Register the controller before yielding so duplicate confirmations cannot race.
   * @param checkpoint - Original confirmation and processed targets.
   * @param restored - Require manual resume for an interrupted batch.
   * @returns Whether initialization succeeded.
   */
  function registerBatch(checkpoint: BatchCheckpoint, restored: boolean) {
    batch = createUnfollowBatch(checkpoint, restored, sync => {
      batch = undefined

      if (sync) {
        const { command } = checkpoint

        startSync(command.syncPreferences, command.viewer.viewerId)
      }
    })

    return batch.ready
  }

  const ready = browser.storage.session
    ?.get(FOLLOWING_JOB_KEY)
    .then(async data => {
      const checkpoint = await readBatch()

      if (checkpoint) {
        await registerBatch(checkpoint, true)

        return true
      }

      // A cancelled or completed batch may have lost its final session update.
      const previous = await browser.storage.session.get(UNFOLLOW_JOB_KEY)
      const old = v.safeParse(UnfollowJobSchema, previous[UNFOLLOW_JOB_KEY])

      if (old.success && !old.output.isFinished) {
        await browser.storage.session.set({
          [UNFOLLOW_JOB_KEY]: {
            ...old.output,
            isFinished: true,
            stopped: true,
          },
        })
      }

      const saved = v.safeParse(FollowingJobSchema, data[FOLLOWING_JOB_KEY])

      const progress = await readSyncProgress()

      if (progress) {
        const stage =
          saved.success && saved.output.id === progress.id
            ? saved.output.stage
            : undefined

        paused = { ...progress, state: SYNC_STATES.paused, stage }
        await browser.storage.session.set({ [FOLLOWING_JOB_KEY]: paused })
      } else if (
        saved.success
        && (saved.output.state === SYNC_STATES.running
          || saved.output.state === SYNC_STATES.paused)
      ) {
        // A session-only record from an older build has no validated member data.
        await browser.storage.session.set({
          [FOLLOWING_JOB_KEY]: { ...saved.output, state: SYNC_STATES.failed },
        })
      }

      return true
    })
    .catch(() => false)

  return async (message: unknown, sender: Sender) => {
    const page = sender.url?.split('#')[0]
    const isOptionsSender =
      isOptionsUrl(page, browser.runtime.getURL('/options.html'))
      && !!sender.tab
      && sender.frameId === 0

    if (sender.id !== browser.runtime.id || sender.tab?.incognito) {
      return false
    }

    const parsed = v.safeParse(CommandSchema, message)

    if (!parsed.success) {
      return isOptionsSender
        && isRecord(message)
        && message['type'] === RELATIONSHIP_MESSAGES.startSync
        ? { ok: false, error: 'invalid' }
        : false
    }

    if (
      !isOptionsSender
      && (page !== browser.runtime.getURL('/popup.html')
        || !POPUP_COMMANDS.has(parsed.output.type)
        || (sender.tab && sender.frameId !== 0))
    ) {
      return false
    }

    if (!(await ready)) {
      return parsed.output.type === RELATIONSHIP_MESSAGES.startSync
        ? { ok: false, error: 'storage' }
        : false
    }

    const command = parsed.output

    if (command.type === RELATIONSHIP_MESSAGES.restoreBatch) {
      return true
    }

    if (command.type === RELATIONSHIP_MESSAGES.controlBatch) {
      return batch?.control(command) ?? false
    }

    if (command.type === RELATIONSHIP_MESSAGES.startSync) {
      if (batch || paused || active) {
        return {
          ok: false,
          error: 'busy',
        }
      }

      return startSync(command.preferences, command.expectedId)
    }

    if (batch) {
      return false
    }

    if (paused) {
      if (paused.state !== SYNC_STATES.paused || active) {
        return false
      }

      if (
        command.type === RELATIONSHIP_MESSAGES.resumeSync
        && command.id === paused.id
      ) {
        const job = paused

        paused = undefined
        runFollowingJob(job, true)

        return true
      }

      if (
        command.type === RELATIONSHIP_MESSAGES.stopSync
        && command.id === paused.id
      ) {
        const job = paused

        job.state = SYNC_STATES.cancelled

        try {
          await removeSyncProgress(job.id)
        } catch {
          job.state = SYNC_STATES.paused

          return false
        }

        if (job.preferences.autoClose) {
          const tabId = await findSyncTab(job.stage)

          if (tabId !== undefined) {
            await browser.tabs.remove(tabId).catch(() => undefined)
          }
        }

        paused = undefined
        await browser.storage.session.set({ [FOLLOWING_JOB_KEY]: job })

        return true
      }

      return false
    }

    if (command.type === RELATIONSHIP_MESSAGES.resumeSync) {
      return false
    }

    if (command.type === RELATIONSHIP_MESSAGES.startBatch) {
      if (
        active
        || !isValidBatchSize(command)
        || new Set(command.targets.map(item => item.id)).size
          !== command.targets.length
      ) {
        return false
      }

      return registerBatch(
        { id: crypto.randomUUID(), command, outcomes: [] },
        false,
      )
    }

    if (
      command.type === RELATIONSHIP_MESSAGES.stopSync
      || command.type === RELATIONSHIP_MESSAGES.pauseSync
    ) {
      const task = active

      if (
        !task
        || task.job.id !== command.id
        || task.job.state !== SYNC_STATES.running
        || task.committing
        || task.controller.signal.aborted
      ) {
        return false
      }

      const target =
        command.type === RELATIONSHIP_MESSAGES.pauseSync
          ? SYNC_STATES.paused
          : SYNC_STATES.cancelled

      // Finish pending writes before acknowledging the action to either view.
      return new Promise<boolean>(resolve => {
        task.onStop = state => resolve(state === target)
        task.controller.abort(target)
      })
    }

    return true
  }
}
