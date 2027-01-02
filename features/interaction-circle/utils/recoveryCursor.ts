import { createDeferred } from '@ntnyq/utils'
import { browser } from '#imports'
import { getCircleDatabase } from '~/features/interaction-circle/utils/database'
import {
  CIRCLE_CLEANUP_TAB_KEY,
  STATUS_OFFSET_KEY,
} from '~/features/interaction-circle/utils/recovery'
import {
  runCircleTransaction,
  withCircleDeadline,
} from '~/features/interaction-circle/utils/transactions'
import { logger } from '~/utils/logger'

/**
 * Keep stalled storage reads from consuming the startup cleanup budget.
 */
export const CIRCLE_POSITION_READ_TIMEOUT_MS = 100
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
 * @param storageKey - Queue whose cursor must survive the next cold start.
 * @param probe - Full-sized cursor to test against the actual quota.
 * @returns Whether a write to the actual cursor key commits without changing it.
 */
async function canSaveDatabasePosition(
  storageKey: string,
  probe: CleanupPosition,
) {
  return withCircleDeadline(
    CIRCLE_DATABASE_POSITION_TIMEOUT_MS,
    async signal => {
      const db = await getCircleDatabase()

      signal.throwIfAborted()
      const tx = db.transaction('maintenance', 'readwrite')

      return runCircleTransaction(
        tx,
        async () => {
          // Read and restore in one transaction to preserve concurrent advances.
          // A missing cursor must stay absent, including on the first startup.
          const current = await tx.store.get(storageKey)

          await tx.store.put(probe, storageKey)

          if (current === undefined) {
            await tx.store.delete(storageKey)
          } else {
            await tx.store.put(current, storageKey)
          }

          return true
        },
        signal,
      )
    },
  ).catch(() => false)
}

/**
 * @param storageKey - Status or tab verification queue.
 * @param database - Result of the independent database read, including a failed read.
 * @param keyLength - Maximum cursor length for this queue.
 * @returns Positions in revision order and whether rotation needs an independent start.
 */
export async function readQueuePositions(
  storageKey: string,
  database: CleanupPosition | undefined | false,
  keyLength: number,
) {
  const current = latestPositions.get(storageKey)
  const probe = { key: '0'.repeat(keyLength), revision: Date.now() }
  const [session, local, writableDatabase] = await Promise.all([
    readCleanupPosition('session', storageKey),
    readCleanupPosition('local', storageKey),
    !current
      && database !== false
      && canSaveDatabasePosition(storageKey, probe),
  ])
  const copies = [session, local]
  let unavailable = !current && !writableDatabase

  // A readable replica can be frozen at an old reset or offset. Consult the
  // same transaction mode used for advancing the cursor before dispatch.
  if (database === false && (current || copies.some(Boolean))) {
    database = await readCleanupPosition('database', storageKey, 'readwrite')

    if (!current && database !== false) {
      unavailable = !(await canSaveDatabasePosition(storageKey, probe))
    }
  }

  const positions = [...copies, database, current]
    .filter((item): item is CleanupPosition => !!item)
    .sort((a, b) => b.revision - a.revision)
  const latest = positions[0]

  // A readable cursor can be frozen by a write failure. Only probe replicas
  // we could read, and avoid publishing a reset over an unseen database key.
  if (unavailable && (latest || database !== false)) {
    // Extension storage has no rollback. Pad the actual position without
    // advancing its revision, so a late probe still decodes to the same hint.
    const revision = latest?.revision || 1
    const width =
      keyLength
      + Math.max(0, String(probe.revision).length - String(revision).length)
    const key = (latest?.key ?? '').padEnd(width)
    const writable = await withCircleDeadline(
      CIRCLE_POSITION_READ_TIMEOUT_MS,
      () => writePositionCopies(storageKey, { key, revision }, copies),
    ).catch(() => false)

    unavailable = !writable
  }

  if (latest) {
    latestPositions.set(storageKey, latest)
  }

  return {
    positions,
    unavailable,
  }
}

/**
 * A worker with no usable replicas cannot resume deterministically. Vary
 * the first item so repeated cold starts do not always block the same tail.
 * @param length - Number of independent entries awaiting recovery.
 * @returns A valid queue index, used only during a storage outage.
 */
export function chooseRecoveryOffset(length: number) {
  return Math.floor(Math.random() * length)
}

/**
 * @param length - Number of status changes in this snapshot.
 * @returns Next status offset or the start of a new queue.
 */
export async function readStatusOffset(length: number) {
  const database = await readCleanupPosition('database', STATUS_OFFSET_KEY)
  // Recovery adds skipped rows to the starting offset before wrapping.
  const { positions, unavailable } = await readQueuePositions(
    STATUS_OFFSET_KEY,
    database,
    String(length * 2).length,
  )

  return unavailable
    ? chooseRecoveryOffset(length)
    : Number(positions[0]?.key ?? 0)
}

/**
 * All storage areas share a revision. A null key explicitly ends rotation,
 * so a stale replica cannot resurrect a position after a failed clear.
 */
export interface CleanupPosition {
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
 * @param mode - Retry a failed snapshot on the serialized maintenance queue.
 * @returns A valid position, undefined for absence, or false for an unavailable replica.
 */
export async function readCleanupPosition(
  area: 'session' | 'local' | 'database',
  storageKey = CIRCLE_CLEANUP_TAB_KEY,
  mode: 'readonly' | 'readwrite' = 'readonly',
): Promise<CleanupPosition | undefined | false> {
  try {
    const value =
      area === 'database'
        ? await withCircleDeadline(
            mode === 'readwrite' || latestPositions.has(storageKey)
              ? CIRCLE_DATABASE_POSITION_TIMEOUT_MS
              : CIRCLE_COLD_POSITION_TIMEOUT_MS,
            async signal => {
              const db = await getCircleDatabase()

              signal.throwIfAborted()
              const tx = db.transaction('maintenance', mode)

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
          || (/^\d* *$/.test(value.key)
            && Number.isSafeInteger(Number(value.key))))))
    && 'revision' in value
    && typeof value.revision === 'number'
    && Number.isSafeInteger(value.revision)
    && value.revision > 0
    && value.revision < Number.MAX_SAFE_INTEGER
  ) {
    return {
      key: value.key?.trimEnd() || null,
      revision: value.revision,
    }
  }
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
export function saveCleanupPosition(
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

  return writePositionCopies(storageKey, position)
}

/**
 * @param storageKey - Independent queue being updated.
 * @param position - Latest known revision for this worker.
 * @param readable - Exclude failed reads when testing whether a frozen copy can advance.
 * @returns True on the first successful replica write.
 */
function writePositionCopies(
  storageKey: string,
  position: CleanupPosition,
  readable?: (CleanupPosition | undefined | false)[],
) {
  const accepted = createDeferred<boolean>()
  const copies = (['session', 'local'] as const).map(async (area, index) => {
    if (
      readable?.[index] !== false
      && (await writeCleanupPosition(area, storageKey, position))
    ) {
      accepted.resolve(true)
    }
  })

  Promise.all(copies).then(() => accepted.resolve(false))

  return accepted.promise
}
