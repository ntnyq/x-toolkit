import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { raceWithSignal } from '@ntnyq/utils'
import { CIRCLE_CLEANUP_TAB_KEY } from '~/features/interaction-circle/utils/recovery'
import {
  CIRCLE_CLEANUP_TIMEOUT_MS,
  releaseCircleTab,
} from '~/features/interaction-circle/utils/tabLifecycle'
import { protectCircleTabRelease } from '~/features/interaction-circle/utils/tabRelease'
import { logger } from '~/utils/logger'
import {
  chooseRecoveryOffset,
  readCleanupPosition,
  readQueuePositions,
  saveCleanupPosition,
} from './recoveryCursor'
import { saveCleanupResult } from './tabPersistence'
import type {
  CircleTabOwnership,
  CleanupTab,
} from '~/features/interaction-circle/types'
import type { CircleMaintenance } from '~/features/interaction-circle/utils/recovery'
import type { CleanupPosition } from './recoveryCursor'

/**
 * Milliseconds to start verifications and retry writes. Final ownership decisions must still be saved.
 */
const CIRCLE_STARTUP_CLEANUP_TIMEOUT_MS = 2000

/**
 * Allow in-flight transactions one additional second to commit after verification stops.
 */
export const CIRCLE_WRITE_GRACE_MS = 1000
/**
 * Limit simultaneous tab lookups and ownership checks during startup.
 */
const CIRCLE_STARTUP_CLEANUP_CONCURRENCY = 3

/**
 * Mirror the IndexedDB primary keys without persisting account IDs or URLs in extension storage.
 * @param run - Checkpoint whose retry count and position may change between starts.
 * @returns A scheduling key compatible with positions saved by Web Crypto.
 */
function getCleanupTabKey(run: CleanupTab) {
  const key =
    'avatarOwnerId' in run
      ? ['avatarTabs', run.avatarOwnerId, run.tabId, run.url]
      : ['runs', run.ownerId, run.runId, run.source]

  // Hash only the selected checkpoint and matching tab IDs. Synchronous hashing
  // keeps both lookups and saves independent of the tab verification deadline.
  return `${run.tabId}:${bytesToHex(sha256(utf8ToBytes(JSON.stringify(key))))}`
}

/**
 * @param runs - Current queue after expiry and retry ordering.
 * @param key - First interrupted or skipped checkpoint from the previous startup.
 * @returns Its current index, or undefined when the checkpoint is gone.
 */
function findCleanupOffset(runs: CleanupTab[], key: string | undefined) {
  if (key) {
    for (const [index, run] of runs.entries()) {
      if (key.startsWith(`${run.tabId}:`) && getCleanupTabKey(run) === key) {
        return index
      }
    }
  }

  return undefined
}

/**
 * @param runs - Ordered checkpoints in this startup.
 * @param positions - Available copies, newest first.
 * @returns First matching position, or the normal retry order after a reset.
 */
function resolveCleanupOffset(
  runs: CleanupTab[],
  positions: CleanupPosition[],
) {
  for (const { key } of positions) {
    if (key === null) {
      break
    }

    const offset = findCleanupOffset(runs, key)

    if (offset !== undefined) {
      return offset
    }
  }

  return 0
}

/**
 * Rotate the verification queue without dropping entries skipped by a deadline.
 * @param ownership - Registry shared with scans and account clears.
 * @param maintenance - Status writes deferred by startup recovery.
 * @param candidates - Complete checkpoint snapshot, including deferred visits.
 */
export async function runRecoveryQueue(
  ownership: CircleTabOwnership,
  maintenance: CircleMaintenance,
  candidates: CleanupTab[],
) {
  const handled = new Set<CleanupTab>()
  // Independent portraits and previously committed timelines remain eligible.
  const runs = candidates.filter(
    tab => 'avatarOwnerId' in tab || !maintenance.deferred?.has(tab),
  )
  const canRotate = runs.length > CIRCLE_STARTUP_CLEANUP_CONCURRENCY

  // Complete all bounded reads and probes before starting the verification
  // clock. The longest path is a cold read, two replica checks and two
  // readwrite transactions (2000 + 2 * 100 + 2 * 500 ms).
  // Each tab key includes a decimal ID, a colon and a hex digest.
  const { positions, unavailable } = canRotate
    ? await readQueuePositions(
        CIRCLE_CLEANUP_TAB_KEY,
        await readCleanupPosition('database'),
        runs.reduce(
          (width, run) => Math.max(width, String(run.tabId).length),
          0,
        )
          + 1
          + sha256.outputLen * 2,
      )
    : { positions: [], unavailable: false }
  const offset = unavailable
    ? chooseRecoveryOffset(runs.length)
    : resolveCleanupOffset(runs, positions)

  let assigned = 0
  let firstInterrupted = runs.length
  let hasDeferredWrite = false
  const deadline = performance.now() + CIRCLE_STARTUP_CLEANUP_TIMEOUT_MS
  let hasCleanupFailure = false
  const controller = new AbortController()
  const writes = new AbortController()
  const writeTimer = setTimeout(
    () => writes.abort(),
    CIRCLE_STARTUP_CLEANUP_TIMEOUT_MS + CIRCLE_WRITE_GRACE_MS,
  )
  const { signal } = controller
  const timer = setTimeout(
    () => controller.abort(),
    CIRCLE_STARTUP_CLEANUP_TIMEOUT_MS,
  )

  // Check elapsed time too, since a queued timer can run after a write resolves.
  function isExpired() {
    return signal.aborted || performance.now() >= deadline
  }

  function persist(run: CleanupTab, committed?: () => void) {
    return raceWithSignal(
      saveCleanupResult(run, writes.signal, committed),
      writes.signal,
    ).catch(() => {
      hasCleanupFailure = true
    })
  }

  // Start confirmed releases immediately, even if a previous retry has stalled.
  async function cleanPendingTabs(offset: number) {
    let pendingWrite: Promise<void> | undefined

    while (assigned < runs.length && !isExpired()) {
      const position = assigned++
      const run = runs[(offset + position) % runs.length]!
      const hasFullWindow =
        performance.now() + CIRCLE_CLEANUP_TIMEOUT_MS <= deadline

      try {
        const released =
          ownership.has(run.tabId, run.url)
          || (await releaseCircleTab(run.tabId, run.url, signal, ownership))
          // A removal notification can precede a rejected browser promise.
          || ownership.has(run.tabId, run.url)

        // A full per-tab timeout counts as an attempt even when both timers fire
        // together. Only a shortened verification needs priority on restart.
        if (!released && !hasFullWindow && isExpired()) {
          firstInterrupted = Math.min(firstInterrupted, position)
        }

        if (released) {
          ownership.retire(run.tabId, run.url)
          handled.add(run)
        }

        const release = released
          ? persist(run, protectCircleTabRelease(run.tabId, run.url))
          : undefined

        await pendingWrite

        // Never discard a confirmed release or loss of ownership. A reloaded
        // document cannot remember that the user took over its predecessor.
        if (!released && isExpired()) {
          hasDeferredWrite = true
          break
        }

        pendingWrite = release ?? persist(run)
      } catch {
        // Leave the checkpoint for the next startup and continue with other tabs.
        hasCleanupFailure = true
      }
    }

    await pendingWrite
  }

  try {
    // The write deadline aborts outstanding transactions before commands resume.
    const results = await Promise.allSettled(
      Array.from({ length: CIRCLE_STARTUP_CLEANUP_CONCURRENCY }, () =>
        cleanPendingTabs(offset),
      ),
    )

    if (
      hasCleanupFailure
      || results.some(result => result.status === 'rejected')
    ) {
      logger.warn('Circle tab cleanup failed')
    }

    // Positions are relative to the original queue, independent of completion
    // order. A shortened verification precedes any undispatched checkpoint.
    const resumeAt = Math.min(firstInterrupted, assigned)

    if ((hasCleanupFailure || hasDeferredWrite) && resumeAt < runs.length) {
      const key = getCleanupTabKey(runs[(offset + resumeAt) % runs.length]!)

      saveCleanupPosition(key, positions[0]?.revision)
    } else if (positions.some(position => position.key !== null)) {
      saveCleanupPosition(null, positions[0]?.revision)
    }
  } finally {
    clearTimeout(timer)
    clearTimeout(writeTimer)

    // Transfer unverified visits to the idle listeners before startup stops.
    // The registry immediately protects any takeover already observed.
    for (const run of candidates) {
      if (!handled.has(run)) {
        ownership.track(run.tabId, run.url)
      }
    }
  }
}
