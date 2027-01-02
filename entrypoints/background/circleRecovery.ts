import { getCircleDatabase } from '~/features/interaction-circle/utils/database'
import {
  expireCircleData,
  STATUS_OFFSET_KEY,
} from '~/features/interaction-circle/utils/recovery'
import {
  CIRCLE_POSITION_READ_TIMEOUT_MS,
  readStatusOffset,
  saveCleanupPosition,
} from '~/features/interaction-circle/utils/recoveryCursor'
import {
  CIRCLE_WRITE_GRACE_MS,
  runRecoveryQueue,
} from '~/features/interaction-circle/utils/recoveryQueue'
import { recoverCircleRuns } from '~/features/interaction-circle/utils/repository'
import { pruneCircleTabReleases } from '~/features/interaction-circle/utils/tabRelease'
import { withCircleDeadline } from '~/features/interaction-circle/utils/transactions'
import { logger } from '~/utils/logger'
import type {
  CircleTabOwnership,
  CleanupTab,
} from '~/features/interaction-circle/types'
import type { CircleMaintenance } from '~/features/interaction-circle/utils/recovery'

/**
 * Allow five seconds for interrupted-run updates.
 */
const CIRCLE_RECOVERY_TIMEOUT_MS = 5000

/**
 * Preserve unfinished checkpoints for the next startup when tab lookups stall.
 * @param ownership - Continuous observations from the start of this worker.
 * @returns Distinguishes committed work, deferred writes, a missing snapshot
 * and a failed database connection.
 */
async function recoverCircleTabs(ownership: CircleTabOwnership) {
  const maintenance: CircleMaintenance = {
    expired: [],
    readOffset: readStatusOffset,
  }

  try {
    await cleanRecoveredTabs(ownership, maintenance)
  } catch {
    logger.warn('Circle recovery failed')

    ownership.preserve(true)

    return maintenance.connected ? 'incomplete' : 'failed'
  }

  maintenance
    .retire?.()
    .catch(() => logger.warn('Circle release cleanup failed'))
  expireCircleData().catch(() => logger.warn('Circle expiration failed'))

  ownership.recovered()

  return maintenance.deferred?.size ? 'deferred' : 'ready'
}

/**
 * @param ownership - Tabs activated or navigated since startup began.
 * @param maintenance - Work excluded from the verification deadline.
 */
async function cleanRecoveredTabs(
  ownership: CircleTabOwnership,
  maintenance: CircleMaintenance,
) {
  // Keep activation tracking live during migration and give recovery its own deadline.
  // The manager keeps the listeners alive if both opens fail.
  // A retry must still run checkpoint recovery before any command can start a scan.
  await getCircleDatabase().catch(() => getCircleDatabase())
  maintenance.connected = true
  const candidates = (
    await withCircleDeadline(CIRCLE_RECOVERY_TIMEOUT_MS, signal =>
      recoverCircleRuns(signal, maintenance),
    ).catch((error: unknown) => {
      // Never infer ownership from a partial read. Keep release guards until
      // all status changes commit on a future startup.
      if (!maintenance.pending) {
        throw error
      }

      logger.warn('Circle status recovery incomplete')

      return maintenance.pending
    })
  ).filter((run): run is CleanupTab => run.tabId !== undefined)

  if (maintenance.nextOffset !== undefined) {
    const offset = maintenance.nextOffset

    const saved = saveCleanupPosition(
      offset ? String(offset) : null,
      0,
      STATUS_OFFSET_KEY,
    )
    const resume = maintenance.resume

    if (
      resume
      && !(await withCircleDeadline(
        CIRCLE_POSITION_READ_TIMEOUT_MS,
        () => saved,
      ).catch(() => false))
    ) {
      // Use one bounded pass before commands resume. Reuse the snapshot so
      // no concurrent scan can be mistaken for an interrupted one.
      await withCircleDeadline(CIRCLE_WRITE_GRACE_MS, resume).catch(() =>
        logger.warn('Circle fallback recovery incomplete'),
      )
    }
  }

  pruneCircleTabReleases([...candidates, ...maintenance.expired])
  await runRecoveryQueue(ownership, maintenance, candidates)
}

/**
 * Let commands proceed between bounded retries of interrupted status writes.
 */
const CIRCLE_RECOVERY_RETRY_MS = 5000
/**
 * Avoid repeatedly opening transactions when a long-lived background has
 * no incoming commands. Suspended workers resume from the stored cursor.
 */
const CIRCLE_IDLE_RETRY_MS = 60_000

/**
 * Serialize startup and idle recovery while preserving observations across failed opens.
 * @param ownership - Worker-scoped tab registry.
 * @param isBusy - Whether a live scan or clear currently owns the writer.
 * @returns Shared readiness promise for each admitted command.
 */
export function createCircleRecovery(
  ownership: CircleTabOwnership,
  isBusy: () => boolean,
) {
  let startup: ReturnType<typeof ownership.watch> | undefined
  let ready: Promise<boolean> | undefined
  let retryAt = Infinity
  let idleRetry: ReturnType<typeof setTimeout> | undefined

  function resumeWhenIdle() {
    if (isBusy()) {
      idleRetry = setTimeout(resumeWhenIdle, CIRCLE_IDLE_RETRY_MS)

      return
    }

    ready = connect()
  }

  async function connect() {
    if (typeof indexedDB === 'undefined') {
      return true
    }

    clearTimeout(idleRetry)
    idleRetry = undefined
    retryAt = Infinity
    // A failed snapshot keeps its original listener until a complete read.
    startup ??= ownership.watch()
    ownership.beginRecovery()
    const result = await recoverCircleTabs(ownership)

    if (result === 'ready' || result === 'deferred') {
      startup.stop()
      startup = undefined

      if (result === 'deferred') {
        retryAt = performance.now() + CIRCLE_RECOVERY_RETRY_MS
      }
    } else {
      // A validated command may retry a missing snapshot immediately.
      ready = undefined
    }

    // First failures and subsequent retries share one bounded idle timer.
    // connect() cancels it when an incoming command starts recovery first.
    if (result !== 'ready') {
      idleRetry = setTimeout(resumeWhenIdle, CIRCLE_IDLE_RETRY_MS)
    }

    return result !== 'failed'
  }

  ready = connect()

  return () => {
    if (performance.now() >= retryAt) {
      resumeWhenIdle()
    }

    return (ready ??= connect())
  }
}
