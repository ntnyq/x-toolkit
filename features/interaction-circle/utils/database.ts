import { raceWithSignal } from '@ntnyq/utils'
import { openDB, unwrap } from 'idb'
import { migrateLegacyCircle } from './migrateLegacy'
import type { DBSchema } from 'idb'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type {
  CircleCapturePage,
  CircleSource,
} from '~/schemas/interaction-circle/model'
import type { CircleInteraction } from './aggregate'

/**
 * Source checkpoint committed atomically with its page.
 */
export type CircleSourceRun = {
  /**
   * Account handle captured at collection time.
   */
  ownerHandle?: string
  /**
   * Account that owns the captured data.
   */
  ownerId: string
  /**
   * Identifier shared by the sources in one collection.
   */
  runId: string
  /**
   * Timeline supplying this checkpoint.
   */
  source: CircleSource
  /**
   * Requested time interval.
   */
  range: CircleQuery['range']
  /**
   * Last checkpoint update in epoch milliseconds.
   */
  updatedAtMs: number
  /**
   * Current collection state or termination reason.
   */
  status:
    | 'running'
    | 'interrupted'
    | 'cancelled'
    | 'accountChanged'
    | 'rateLimit'
    | 'denied'
    | 'invalid'
    | 'timeout'
    | 'end'
    | 'boundary'
    | 'idle'
    | 'limit'
    | 'detached'
    | 'error'
  /**
   * Number of pages processed.
   */
  pages: number
  /**
   * Number of posts processed.
   */
  posts: number
  /**
   * Number of excluded items.
   */
  excluded: number
  /**
   * Earliest recorded timestamp in epoch milliseconds.
   */
  earliestMs?: number
  /**
   * Latest recorded timestamp in epoch milliseconds.
   */
  latestMs?: number
  /**
   * Retry tab cleanup independently of the saved collection outcome.
   */
  cleanupPending?: boolean
  /**
   * Failed startup attempts, used to prioritize tabs skipped by the deadline.
   */
  cleanupAttempts?: number
  /**
   * Browser tab used to collect this source.
   */
  tabId?: number
  /**
   * Source page used for collection.
   */
  url: string
}
/**
 * Account-prefixed keys keep local rankings isolated.
 */
export interface CircleDatabaseSchema extends DBSchema {
  /**
   * The primary key supplies ranking fields without cloning event values.
   */
  ranking: {
    /**
     * Account, direction, kind, time, participant and action in sort order.
     */
    key: string
    /**
     * Full observation including provenance for subsequent merges.
     */
    value: CircleInteraction
    /**
     * Secondary lookups for retention and deduplication.
     */
    indexes: {
      /**
       * Epoch milliseconds for global expiry.
       */
      time: number
      /**
       * Stable identity with a participant prefix for orphan cleanup.
       */
      identity: [string, string, string]
    }
  }
  /**
   * Public identity fields for participants.
   */
  profiles: {
    key: [string, string]
    value: CircleCapturePage['profiles'][number] & {
      ownerId: string
      updatedAtMs: number
    }
  }
  /**
   * Per-source status, including incomplete reads.
   */
  runs: {
    key: [string, string, CircleSource]
    value: CircleSourceRun & {
      /**
       * Omitted from the recovery index for settled checkpoints.
       */
      recoveryOwner?: string
    }
    indexes: {
      /**
       * Expiry cutoff in epoch milliseconds.
       */
      updated: number
      /**
       * Sparse account index for interrupted scans and outstanding tab cleanup.
       */
      recovery: string
      latest: [string, CircleSource, number]
      // A short prefix seeks past the rest of one account in a descending cursor.
      account: [string] | [string, number, string, CircleSource, string]
    }
  }
  /**
   * Queue positions only. Independent of account data and extension storage quotas.
   */
  maintenance: {
    /**
     * Status or tab verification queue.
     */
    key: string
    /**
     * Rotation position and its monotonic revision across storage replicas.
     */
    value: { key: string | null; revision: number }
  }
  /**
   * Documents whose ownership ended before the final checkpoint transaction.
   */
  releasedTabs: {
    /**
     * Account, browser tab and original URL including the random scan marker.
     */
    key: [string, number, string]
    value: true
  }
  /**
   * Each portrait lookup has its own checkpoint.
   */
  avatarTabs: {
    /**
     * Owner, browser tab ID and original URL.
     */
    key: [string, number, string]
    value: Required<Pick<CircleSourceRun, 'tabId' | 'url'>> & {
      /**
       * Stable participant ID for deduplication across scans and handle changes.
       */
      peerId?: string
      /**
       * Start of the local retention window in epoch milliseconds.
       */
      createdAtMs: number
      /**
       * Failed startup attempts, independent of the original retention window.
       */
      cleanupAttempts?: number
    }
  }
}

/**
 * Seven big-endian bytes cover a 53-bit timestamp without surrogate code units.
 */
export const RANKING_TIME_WIDTH = 7

/**
 * The low word holds the final four bytes of a safe integer.
 */
const WORD_SIZE = 2 ** 32

/**
 * @param time - Positive epoch milliseconds in the validated Date range.
 * @returns A descending sort key so recent singletons enter the heap first.
 */
export function encodeRankingTime(time: number) {
  const reversed = Number.MAX_SAFE_INTEGER - time
  const high = Math.floor(reversed / WORD_SIZE)

  return String.fromCodePoint(
    high >>> 16,
    (high >>> 8) & 255,
    high & 255,
    reversed >>> 24,
    (reversed >>> 16) & 255,
    (reversed >>> 8) & 255,
    reversed & 255,
  )
}

/**
 * @param key - Complete primary key returned by IndexedDB.
 * @param offset - First byte following the owner, direction and kind.
 * @returns Exact epoch milliseconds without allocating a timestamp substring.
 */
export function decodeRankingTime(key: string, offset: number) {
  let reversed = 0

  for (let i = offset; i < offset + RANKING_TIME_WIDTH; i++) {
    reversed = reversed * 256 + key.codePointAt(i)!
  }

  return Number.MAX_SAFE_INTEGER - reversed
}

/**
 * Stable on-disk codes independent of priority order.
 */
const RANKING_KIND_CODES = {
  /**
   * Direct replies.
   */
  reply: 'a',
  /**
   * Reposts without comments.
   */
  repost: 'b',
  /**
   * Account mentions.
   */
  mention: 'c',
  /**
   * Quote posts.
   */
  quote: 'd',
} as const satisfies Record<CircleInteraction['kind'], string>

/**
 * @param ownerId - Decimal account ID.
 * @param direction - Incoming or outgoing actions.
 * @param kind - Interaction category.
 * @returns Stable prefix independent of display and priority order.
 */
export function getRankingPrefix(
  ownerId: string,
  direction: CircleInteraction['direction'],
  kind: CircleInteraction['kind'],
) {
  const code = RANKING_KIND_CODES[kind]

  return `${ownerId}:${direction[0]}${code}`
}

/**
 * @param row - Deduplicated interaction with decimal identifiers.
 * @returns Covering primary key ordered by filter, time, peer and unique action.
 */
export function getRankingKey(row: CircleInteraction) {
  return `${getRankingPrefix(row.ownerId, row.direction, row.kind)}${encodeRankingTime(row.occurredAtMs)}:${row.peerId}:${row.actionPostId}`
}

/**
 * @param run - Checkpoint about to be persisted.
 * @returns Sparse index membership for both unfinished and pending cleanup work.
 */
export function toStoredRun(run: CircleSourceRun) {
  return {
    ...run,
    recoveryOwner:
      run.status === 'running' || run.cleanupPending ? run.ownerId : undefined,
  }
}

/**
 * Rebuild the ranking from authoritative version-one events in the upgrade
 * transaction. Queue each read behind the preceding writes to bound memory.
 * @param tx - Native upgrade transaction containing the legacy store.
 * @param ranking - Empty replacement with the new unique identity index.
 * @param progress - Renew the open deadline while upgrade requests are completing.
 */
function migrateEvents(
  tx: IDBTransaction,
  ranking: IDBObjectStore,
  progress?: () => void,
) {
  const events = tx.objectStore('events')
  const batchSize = 1024

  // Observe each completed insert, including slow final batches below 32 rows.
  if (progress) {
    tx.addEventListener('success', progress, true)
  }

  function copyBatch(range?: IDBKeyRange) {
    const request = events.getAll(range, batchSize)

    request.onsuccess = () => {
      const rows: CircleInteraction[] = request.result

      for (const row of rows) {
        ranking.add(row, getRankingKey(row))
      }

      if (rows.length < batchSize) {
        tx.db.deleteObjectStore('events')

        return
      }

      const last = rows.at(-1)!

      copyBatch(
        IDBKeyRange.lowerBound(
          [last.ownerId, last.actionPostId, last.peerId],
          true,
        ),
      )
    }
  }

  copyBatch()
}

/**
 * Create a fresh database or consolidate the previous event and ranking stores.
 * @param progress - Renew the inactivity deadline during a version upgrade.
 * @param signal - Prevent a late open from running a stale upgrade.
 * @returns An independent connection to the interaction circle database.
 */
export function openCircleDatabase(
  progress?: () => void,
  signal?: AbortSignal,
) {
  return openDB<CircleDatabaseSchema>('x-toolkit-circle', 3, {
    upgrade(db, oldVersion, _, tx) {
      // The open request reports upgrade failures. Also consume the separate
      // transaction rejection if an inactivity timeout aborts the upgrade.
      tx.done.catch(() => undefined)

      if (signal?.aborted) {
        tx.abort()

        return
      }

      progress?.()

      if (signal) {
        const upgrade = unwrap(tx)
        const abort = () => {
          try {
            upgrade.abort()
          } catch {
            // The transaction may already be committing.
          }
        }
        const detach = () => signal.removeEventListener('abort', abort)

        signal.addEventListener('abort', abort, { once: true })
        upgrade.addEventListener('complete', detach, { once: true })
        upgrade.addEventListener('abort', detach, { once: true })
      }

      db.createObjectStore('maintenance')

      // Version two already has the consolidated ranking and recovery indexes.
      if (oldVersion === 2) {
        return
      }

      if (oldVersion === 1) {
        db.deleteObjectStore('ranking')
      }

      const ranking = db.createObjectStore('ranking')

      ranking.createIndex('time', 'occurredAtMs')
      ranking.createIndex('identity', ['ownerId', 'peerId', 'actionPostId'], {
        unique: true,
      })

      if (oldVersion === 1) {
        migrateEvents(unwrap(tx), unwrap(ranking), progress)

        return
      }

      const runs = db.createObjectStore('runs', {
        keyPath: ['ownerId', 'runId', 'source'],
      })

      runs.createIndex('account', [
        'ownerId',
        'updatedAtMs',
        'runId',
        'source',
        'ownerHandle',
      ])
      runs.createIndex('latest', ['ownerId', 'source', 'updatedAtMs'])
      runs.createIndex('updated', 'updatedAtMs')
      runs.createIndex('recovery', 'recoveryOwner')
      db.createObjectStore('profiles', { keyPath: ['ownerId', 'userId'] })
      db.createObjectStore('avatarTabs')
      db.createObjectStore('releasedTabs')
    },
  })
}

/**
 * Reuse the connection across source tabs.
 */
let connection: ReturnType<typeof openCircleDatabase> | undefined

/**
 * A forced close can replace the whole database while a ranking is in flight.
 */
let databaseRevision = 0

/**
 * @returns The current storage generation, including abnormal disconnects.
 */
export function getCircleDatabaseRevision() {
  return databaseRevision
}

/**
 * Maximum inactivity during database open, upgrade or migration, in milliseconds.
 */
const CIRCLE_OPEN_TIMEOUT_MS = 5000

/**
 * @param onClose - Invalidate only this attempt on abnormal termination.
 * @returns A connection for the current attempt. IndexedDB cannot cancel an
 * open request, so close its result if the attempt has already timed out.
 */
async function connectCircleDatabase(onClose: () => void) {
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastProgress = -Infinity
  const progress = (event?: Event) => {
    // Requests completing within one millisecond can share the same timer.
    const now = Math.floor(performance.now())

    if (event && now === lastProgress && timer !== undefined) {
      return
    }

    lastProgress = now
    clearTimeout(timer)

    if (!signal.aborted) {
      timer = setTimeout(() => controller.abort(), CIRCLE_OPEN_TIMEOUT_MS)
    }
  }

  progress()

  try {
    const opening = openCircleDatabase(progress, signal).then(db => {
      if (signal.aborted) {
        db.close()
        signal.throwIfAborted()
      }

      return db
    })
    const db = await raceWithSignal(opening, signal)

    db.addEventListener(
      'close',
      () => {
        onClose()
        // A forced close can interrupt the legacy copy before it publishes
        // the connection. Cancel that copy before another attempt can start.
        controller.abort()
      },
      { once: true },
    )

    try {
      progress()
      await raceWithSignal(
        migrateLegacyCircle(db, getRankingKey, toStoredRun, signal, progress),
        signal,
      )
      signal.throwIfAborted()

      return db
    } catch (error) {
      db.close()

      throw error
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @returns The shared database, reopening after failure or abnormal termination.
 */
export async function getCircleDatabase() {
  const pending = (connection ??= connectCircleDatabase(() => {
    if (connection === pending) {
      databaseRevision++
      connection = undefined
    }
  }))

  try {
    return await pending
  } catch (error) {
    if (connection === pending) {
      connection = undefined
    }

    throw error
  }
}
