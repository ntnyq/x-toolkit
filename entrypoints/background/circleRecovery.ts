import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { createDeferred, raceWithSignal } from '@ntnyq/utils'
import { browser } from '#imports'
import { getCircleDatabase } from '~/features/interaction-circle/utils/database'
import {
  CIRCLE_CLEANUP_TIMEOUT_MS,
  closeCircleTab,
} from '~/features/interaction-circle/utils/manager'
import {
  CIRCLE_CLEANUP_TAB_KEY,
  expireCircleData,
  STATUS_OFFSET_KEY,
} from '~/features/interaction-circle/utils/recovery'
import {
  deferCircleTabCleanup,
  recoverCircleRuns,
  removeAvatarTab,
  saveCircle,
} from '~/features/interaction-circle/utils/repository'
import {
  protectCircleTabRelease,
  pruneCircleTabReleases,
} from '~/features/interaction-circle/utils/tabRelease'
import {
  runCircleTransaction,
  withCircleDeadline,
} from '~/features/interaction-circle/utils/transactions'
import { logger } from '~/utils/logger'
import type { CircleTabOwnership } from '~/features/interaction-circle/types'
import type { CircleMaintenance } from '~/features/interaction-circle/utils/recovery'

/**
 * Milliseconds to start verifications and retry writes. Final ownership decisions must still be saved.
 */
const CIRCLE_STARTUP_CLEANUP_TIMEOUT_MS = 2000
/**
 * Allow five seconds for interrupted-run updates.
 */
const CIRCLE_RECOVERY_TIMEOUT_MS = 5000
/**
 * Allow in-flight transactions one additional second to commit after verification stops.
 */
const CIRCLE_WRITE_GRACE_MS = 1000
/**
 * Limit simultaneous tab lookups and ownership checks during startup.
 */
const CIRCLE_STARTUP_CLEANUP_CONCURRENCY = 3
/**
 * Keep stalled storage reads from consuming the startup cleanup budget.
 */
const CIRCLE_POSITION_READ_TIMEOUT_MS = 100
/**
 * Wait briefly for a newer revision when the worker already knows a position.
 */
const CIRCLE_DATABASE_POSITION_TIMEOUT_MS = 500
/**
 * A cold worker can spend up to two seconds locating its only durable cursor.
 * Keep most of the five-second recovery budget available for status writes.
 */
const CIRCLE_COLD_POSITION_TIMEOUT_MS = 2000

/**
 * Most recent position issued by this worker, even while writes are pending.
 */
const latestPositions = new Map<string, CleanupPosition>()

/**
 * @param storageKey - Status or tab verification queue.
 * @param database - Result of the independent database read, including a failed read.
 * @returns Available positions in revision order and whether the database was unreadable.
 */
async function readQueuePositions(
  storageKey: string,
  database: CleanupPosition | undefined | false,
) {
  const copies = await Promise.all([
    readCleanupPosition('session', storageKey),
    readCleanupPosition('local', storageKey),
  ])
  const positions = [...copies, database, latestPositions.get(storageKey)]
    .filter((item): item is CleanupPosition => !!item)
    .sort((a, b) => b.revision - a.revision)
  const latest = positions[0]

  if (latest) {
    latestPositions.set(storageKey, latest)
  }

  return {
    positions,
    unavailable: database === false && !latest,
  }
}

/**
 * A worker with no readable replicas cannot resume deterministically. Vary
 * the first item so repeated cold starts do not always block the same tail.
 * @param length - Number of independent entries awaiting recovery.
 * @returns A valid queue index, used only during a storage outage.
 */
function chooseRecoveryOffset(length: number) {
  return Math.floor(Math.random() * length)
}

/**
 * @param length - Number of status changes in this snapshot.
 * @returns Next status offset or the start of a new queue.
 */
async function readStatusOffset(length: number) {
  const database = await readCleanupPosition('database', STATUS_OFFSET_KEY)
  const { positions, unavailable } = await readQueuePositions(
    STATUS_OFFSET_KEY,
    database,
  )

  return unavailable
    ? chooseRecoveryOffset(length)
    : Number(positions[0]?.key ?? 0)
}

/**
 * Pending portrait or timeline checkpoint with an assigned browser tab.
 */
type CleanupTab = Awaited<ReturnType<typeof recoverCircleRuns>>[number] & {
  /**
   * Browser ID used to narrow the lookup before comparing checkpoint keys.
   */
  tabId: number
}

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
 * All storage areas share a revision. A null key explicitly ends rotation,
 * so a stale replica cannot resurrect a position after a failed clear.
 */
interface CleanupPosition {
  /**
   * Opaque checkpoint identifier or the end of a rotation.
   */
  key: string | null
  /**
   * Monotonically increasing across readable copies.
   */
  revision: number
}

/**
 * @param area - Storage area containing the scheduling hint.
 * @param storageKey - Independent status or tab verification queue.
 * @returns A valid position, undefined for absence, or false for an unavailable replica.
 */
async function readCleanupPosition(
  area: 'session' | 'local' | 'database',
  storageKey = CIRCLE_CLEANUP_TAB_KEY,
): Promise<CleanupPosition | undefined | false> {
  try {
    const value =
      area === 'database'
        ? await withCircleDeadline(
            latestPositions.has(storageKey)
              ? CIRCLE_DATABASE_POSITION_TIMEOUT_MS
              : CIRCLE_COLD_POSITION_TIMEOUT_MS,
            async signal => {
              const db = await getCircleDatabase()

              signal.throwIfAborted()
              const tx = db.transaction('maintenance')

              return runCircleTransaction(
                tx,
                () => tx.store.get(storageKey),
                signal,
              )
            },
          )
        : await withCircleDeadline(
            CIRCLE_POSITION_READ_TIMEOUT_MS,
            async () =>
              (await browser.storage[area]?.get(storageKey))?.[storageKey],
          )

    return parseCleanupPosition(value, storageKey)
  } catch {
    return false
  }
}

/**
 * @param value - Persisted replica, including older unversioned positions.
 * @param storageKey - Queue determining which key format to validate.
 * @returns A comparable revision and a safe offset or document key.
 */
function parseCleanupPosition(
  value: unknown,
  storageKey: string,
): CleanupPosition | undefined {
  if (
    storageKey === STATUS_OFFSET_KEY
    && typeof value === 'number'
    && Number.isSafeInteger(value)
    && value > 0
  ) {
    return {
      key: String(value),
      revision: 0,
    }
  }

  if (storageKey === CIRCLE_CLEANUP_TAB_KEY && typeof value === 'string') {
    return {
      key: value,
      revision: 0,
    }
  }

  if (
    value
    && typeof value === 'object'
    && 'key' in value
    && (value.key === null
      || (typeof value.key === 'string'
        && (storageKey !== STATUS_OFFSET_KEY
          || (/^\d+$/.test(value.key)
            && Number.isSafeInteger(Number(value.key))))))
    && 'revision' in value
    && typeof value.revision === 'number'
    && Number.isSafeInteger(value.revision)
    && value.revision > 0
    && value.revision < Number.MAX_SAFE_INTEGER
  ) {
    return {
      key: value.key,
      revision: value.revision,
    }
  }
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
 * A late success can overwrite a later write in the same area. Repair that
 * copy without blocking startup or issuing a removal on a late rejection.
 * @param area - Replica to update independently of the other area.
 * @param storageKey - Queue being updated.
 * @param position - Version shared by both copies.
 * @returns Whether the replica accepted the write.
 */
async function writeCleanupPosition(
  area: 'local' | 'session',
  storageKey: string,
  position: CleanupPosition,
): Promise<boolean> {
  try {
    const storage = browser.storage[area]

    if (!storage) {
      return false
    }

    await storage.set({ [storageKey]: position })
    const latestCleanupPosition = latestPositions.get(storageKey)

    if (
      latestCleanupPosition
      && latestCleanupPosition.revision > position.revision
    ) {
      return writeCleanupPosition(area, storageKey, latestCleanupPosition)
    }

    return true
  } catch {
    logger.warn('Circle cleanup position could not be updated')

    return false
  }
}

/**
 * Publish one revision to all areas. Never delete on failure, since the
 * rejected write may have been superseded while its promise was pending.
 * @param key - First checkpoint to resume, or null to end rotation.
 * @param previous - Newest revision seen at startup.
 * @param storageKey - Independent status or tab verification queue.
 * @returns Whether an extension storage replica accepted the cursor.
 */
function saveCleanupPosition(
  key: string | null,
  previous = 0,
  storageKey = CIRCLE_CLEANUP_TAB_KEY,
) {
  const position = {
    key,
    revision: Math.max(
      Date.now(),
      (latestPositions.get(storageKey)?.revision ?? 0) + 1,
      previous + 1,
    ),
  }

  const observed = latestPositions.get(storageKey)

  latestPositions.set(storageKey, position)
  // Keep the cursor in a separate transaction so a stalled run cannot roll
  // it back. Conditional writes prevent an older worker from moving it back.
  getCircleDatabase()
    .then(async db => {
      const tx = db.transaction('maintenance', 'readwrite')

      await runCircleTransaction(tx, async () => {
        const previous = await tx.store.get(storageKey)

        // A read timeout can hide a newer cursor. Keep that revision for
        // the next pass instead of replacing it with a speculative start.
        if (
          previous
          && previous.revision > (observed?.revision ?? 0)
          && parseCleanupPosition(previous, storageKey)
        ) {
          if (latestPositions.get(storageKey) === position) {
            // The speculative position may already be in extension storage.
            // Repair both copies with a revision newer than that write.
            const recovered = {
              key: previous.key,
              revision: Math.max(previous.revision, position.revision + 1),
            }

            latestPositions.set(storageKey, recovered)
            writeCleanupPosition('local', storageKey, recovered)
            writeCleanupPosition('session', storageKey, recovered)
          }

          return
        }

        if (!previous || previous.revision < position.revision) {
          await tx.store.put(position, storageKey)
        }
      })
    })
    .catch(() => logger.warn('Circle database position could not be saved'))

  const accepted = createDeferred<boolean>()
  const copies = (['session', 'local'] as const).map(async area => {
    if (await writeCleanupPosition(area, storageKey, position)) {
      accepted.resolve(true)
    }
  })

  Promise.all(copies).then(() => accepted.resolve(false))

  return accepted.promise
}

/**
 * @param run - Checkpoint verified by the current startup worker.
 * @param signal - Deadline shared by retries and ownership updates.
 * @param onReleased - Retire the backup after a durable release. Omitted for retries.
 * @returns A promise that settles after the retry or completion write.
 */
async function saveCleanupResult(
  run: CleanupTab,
  signal: AbortSignal,
  onReleased?: () => void,
) {
  if (!onReleased) {
    await deferCircleTabCleanup(run, signal)
  } else if ('avatarOwnerId' in run) {
    await removeAvatarTab(
      run.avatarOwnerId,
      run.tabId,
      run.url,
      onReleased,
      signal,
    )
  } else {
    await saveCircle(
      {
        ...run,
        cleanupPending: false,
        cleanupAttempts: undefined,
      },
      undefined,
      onReleased,
      signal,
    )
  }
}

/**
 * Preserve unfinished checkpoints for the next startup when tab lookups stall.
 * @param ownership - Continuous observations from the start of this worker.
 * @returns Distinguishes committed work, deferred writes, a missing snapshot
 * and a failed database connection.
 */
export async function recoverCircleTabs(ownership: CircleTabOwnership) {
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
  const handled = new Set<CleanupTab>()
  // Independent portraits and previously committed timelines remain eligible.
  const runs = candidates.filter(
    tab => 'avatarOwnerId' in tab || !maintenance.deferred?.has(tab),
  )
  const canRotate = runs.length > CIRCLE_STARTUP_CLEANUP_CONCURRENCY

  // Resolve the optional database hint before starting the verification
  // budget so a cold read cannot shorten the last full batch of lookups.
  const tabPosition = canRotate
    ? await readCleanupPosition('database')
    : undefined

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
        const closed =
          ownership.has(run.tabId, run.url)
          || (await closeCircleTab(run.tabId, run.url, signal, ownership))
          // A removal notification can precede a rejected browser promise.
          || ownership.has(run.tabId, run.url)

        // A full per-tab timeout counts as an attempt even when both timers fire
        // together. Only a shortened verification needs priority on restart.
        if (!closed && !hasFullWindow && isExpired()) {
          firstInterrupted = Math.min(firstInterrupted, position)
        }

        if (closed) {
          ownership.retire(run.tabId, run.url)
          handled.add(run)
        }

        const release = closed
          ? persist(run, protectCircleTabRelease(run.tabId, run.url))
          : undefined

        await pendingWrite

        // Never discard a confirmed removal or loss of ownership. A reloaded
        // document cannot remember that the user took over its predecessor.
        if (!closed && isExpired()) {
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
    const { positions, unavailable } = canRotate
      ? await readQueuePositions(CIRCLE_CLEANUP_TAB_KEY, tabPosition)
      : { positions: [], unavailable: false }
    const offset = unavailable
      ? chooseRecoveryOffset(runs.length)
      : resolveCleanupOffset(runs, positions)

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
