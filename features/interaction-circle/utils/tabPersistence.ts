import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { createDeferred } from '@ntnyq/utils'
import { browser } from '#imports'
import { logger } from '~/utils/logger'
import { getCircleDatabase } from './database'
import {
  deferCircleTabCleanup,
  removeAvatarTab,
  saveCircle,
} from './repository'
import { runCircleTransaction, withCircleDeadline } from './transactions'
import type { CleanupTab } from '../types'

/**
 * Session storage survives worker restarts even when local storage is full.
 */
export const RELEASE_AREAS = ['local', 'session'] as const

/**
 * Namespace for document fingerprints in extension storage.
 */
const RELEASE_PREFIX = 'circleReleased:'

/**
 * Browser tab IDs are unique only within a session. Use this guard when
 * a failed snapshot prevents matching an observed takeover to its document.
 */
export const TAKEOVER_PREFIX = 'circleTakeover:'
/**
 * Independent keys prevent a delayed address observation from undoing a refusal.
 */
const OBSERVED_PREFIX = 'circleObserved:'

/**
 * Bound a stalled release index scan or transaction.
 */
export const RELEASE_TRANSACTION_TIMEOUT_MS = 3000

/**
 * Milliseconds before a silent session write needs an independent backup.
 */
const TAKEOVER_WRITE_TIMEOUT_MS = 100

/**
 * Session marker and original observation for database recovery.
 */
interface SessionGuard {
  /**
   * Refusal flag or document fingerprint stored in session storage.
   */
  value: true | string
  /**
   * Browser tab for the current lifetime.
   */
  tabId: number
  /**
   * Only permitted route, or null after an unconditional takeover.
   */
  address: string | null
}

/**
 * Retain the latest intended value only while session mutations overlap.
 */
const sessionWrites = new Map<
  string,
  {
    pending: number
    target?: SessionGuard
  }
>()

/**
 * @param key - Session-only observation or takeover marker.
 * @param repair - Restore the current guard after an overlapping mutation.
 * @param target - Desired guard and observation to recover if a late mutation overwrites it.
 */
async function updateSessionGuard(
  key: string,
  repair: (id: number, address: string | null) => Promise<void>,
  target?: SessionGuard,
) {
  const state = sessionWrites.get(key) ?? { pending: 0 }

  state.pending++
  state.target = target
  sessionWrites.set(key, state)
  let repairing = false

  try {
    // A timed-out operation may settle after removal or after tab ID reuse.
    // Reapply the newest value even when a stale removal finishes last.
    for (;;) {
      const desired = state.target

      if (desired === undefined) {
        await browser.storage.session?.remove(key)
      } else {
        await browser.storage.session?.set({ [key]: desired.value })
      }

      if (desired?.value === state.target?.value) {
        return
      }

      repairing = true
    }
  } catch (error) {
    // The original caller may belong to a removed tab. Only the current
    // observation can restore the guard after a failed compensating write.
    if (repairing && state.target) {
      const { tabId, address } = state.target

      await repair(tabId, address)
    } else if (target && target === state.target) {
      throw error
    } else if (!state.target) {
      logger.warn('Circle session guard could not be removed')
    }
  } finally {
    state.pending--

    if (!state.pending) {
      sessionWrites.delete(key)
    }
  }
}

/**
 * @param tabId - Browser tab whose ownership ended.
 * @param url - Original route including the unique scan marker.
 * @returns A document-specific storage key without account or profile details.
 */
export function getReleaseKey(tabId: number, url: string) {
  return (
    RELEASE_PREFIX
    + bytesToHex(sha256(utf8ToBytes(JSON.stringify([tabId, url]))))
  )
}

/**
 * @param area - Independent storage replica.
 * @param key - Backup whose checkpoint has been retired.
 */
export async function removeBackup(
  area: (typeof RELEASE_AREAS)[number],
  key: string,
) {
  try {
    await browser.storage[area]?.remove(key)
  } catch {
    logger.warn('Circle tab release backup could not be removed')
  }
}

/**
 * @param hasRelease - Synchronous veto for releases arriving during the read.
 * @param tabId - Candidate verified by the current document.
 * @param url - Route captured before the original lookup.
 * @param recovered - Check session-only evidence if the creator no longer exists.
 * @returns True on the first positive replica, false only for confirmed absence,
 * or undefined when at least one read failed and no release was found.
 */
export async function readCircleTabRelease(
  hasRelease: (key: string) => boolean,
  tabId: number,
  url: string,
  recovered = true,
) {
  const key = getReleaseKey(tabId, url)

  if (hasRelease(key)) {
    return true
  }

  const found = createDeferred<true>()

  async function read(
    area: (typeof RELEASE_AREAS)[number],
    storageKey: string,
  ) {
    try {
      const store = browser.storage[area]

      if (!store && area === 'session') {
        return false
      }

      const values = await store.get(storageKey)

      const value = values[storageKey]

      if (
        (value !== undefined
          && (!storageKey.startsWith(OBSERVED_PREFIX) || value !== key))
        || hasRelease(key)
      ) {
        found.resolve(true)

        return true
      }

      return false
    } catch {
      return undefined
    }
  }

  const reads = RELEASE_AREAS.map(area => read(area, key))

  if (recovered) {
    reads.push(
      read('session', TAKEOVER_PREFIX + tabId),
      read('session', OBSERVED_PREFIX + tabId),
    )
  }

  return Promise.race([
    found.promise,
    Promise.all(reads).then(results => {
      if (hasRelease(key) || results.includes(true)) {
        return true
      }

      return results.includes(undefined) ? undefined : false
    }),
  ])
}

/**
 * Commit only matches from a single consistent recovery snapshot.
 * @param signal - Shared transaction deadline.
 * @param isRefused - Match observations against this checkpoint generation.
 * @param matched - Retain matches for isolated retries even after rollback.
 */
export async function persistCircleReleases(
  signal: AbortSignal,
  isRefused: (id: number, url: string) => boolean,
  matched: [string, number, string][],
) {
  const db = await getCircleDatabase()

  signal.throwIfAborted()
  const tx = db.transaction(['runs', 'avatarTabs', 'releasedTabs'], 'readwrite')

  return runCircleTransaction(
    tx,
    async () => {
      // Observe each request before issuing the next. A synchronous throw
      // from getAllKeys would otherwise leave an aborted getAll unhandled.
      const runs = await tx.objectStore('runs').index('recovery').getAll()
      const portraits = await tx.objectStore('avatarTabs').getAllKeys()

      for (const { ownerId, tabId, url } of runs) {
        if (tabId !== undefined && isRefused(tabId, url)) {
          matched.push([ownerId, tabId, url])
        }
      }

      for (const key of portraits) {
        const [, id, url] = key

        if (isRefused(id, url)) {
          matched.push(key)
        }
      }

      const store = tx.objectStore('releasedTabs')

      for (const key of matched) {
        await store.put(true, key)
      }
    },
    signal,
  )
}

/**
 * @param tabId - Session-scoped browser ID.
 * @param address - A marked address, unconditional refusal, or removal.
 * @param isCurrent - Whether the tab still belongs to this observation.
 * @param repair - Queue a replacement after an overlapping write fails.
 * @returns Whether session storage accepted the observation.
 */
export async function writeSessionGuard(
  tabId: number,
  address: string | null | false,
  isCurrent: () => boolean,
  repair: (id: number, address: string | null) => Promise<void>,
) {
  const key = TAKEOVER_PREFIX + tabId
  const observed = OBSERVED_PREFIX + tabId
  const session = browser.storage.session

  if (address === false) {
    await Promise.all([
      updateSessionGuard(key, repair),
      updateSessionGuard(observed, repair),
    ])

    return true
  }

  if (session) {
    await withCircleDeadline(TAKEOVER_WRITE_TIMEOUT_MS, async signal => {
      if (address === null) {
        await updateSessionGuard(key, repair, {
          value: true,
          tabId,
          address: null,
        })
      } else {
        const fingerprint = getReleaseKey(tabId, address)
        const previous = (await session.get(observed))[observed]

        signal.throwIfAborted()

        if (!isCurrent()) {
          return
        }

        if (previous !== undefined && previous !== fingerprint) {
          await updateSessionGuard(key, repair, {
            value: true,
            tabId,
            address: null,
          })
        } else {
          await updateSessionGuard(observed, repair, {
            value: fingerprint,
            tabId,
            address,
          })
        }
      }
    })

    return true
  }

  return false
}
/**
 * @param area - Independent storage replica.
 * @param key - Document fingerprint to persist across worker restarts.
 * @param release - Only this generation receives credit for a successful write.
 * @param release.saved - Replicas already updated for this generation.
 * @param isPending - Whether any generation still needs this key.
 */
export async function saveReleaseBackup(
  area: (typeof RELEASE_AREAS)[number],
  key: string,
  release: { saved: Set<(typeof RELEASE_AREAS)[number]> },
  isPending: (key: string) => boolean,
) {
  try {
    const store = browser.storage[area]

    if (!store) {
      return
    }

    await store.set({ [key]: true })
    release.saved.add(area)

    // A clear or commit may have completed before this replica accepted the write.
    if (!isPending(key)) {
      await removeBackup(area, key)
    }
  } catch {
    logger.warn('Circle tab release backup could not be saved')
  }
}

/**
 * @param run - Checkpoint verified by the current startup worker.
 * @param signal - Deadline shared by retries and ownership updates.
 * @param onReleased - Retire the backup after a durable release. Omitted for retries.
 * @returns A promise that settles after the retry or completion write.
 */
export async function saveCleanupResult(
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
 * @param isOrphan - Recheck live visits after each asynchronous replica listing.
 */
export function pruneReleaseBackups(isOrphan: (key: string) => boolean) {
  for (const area of RELEASE_AREAS) {
    const store = browser.storage[area]

    if (!store) {
      continue
    }

    // Older engines expose keys only through a snapshot. Never copy unrelated
    // values into the cleanup queue or log them.
    const snapshot = store.getKeys
      ? store.getKeys()
      : store.get(null).then(Object.keys)

    snapshot
      .then(keys => {
        for (const key of keys) {
          if (key.startsWith(RELEASE_PREFIX) && isOrphan(key)) {
            removeBackup(area, key)
          }
        }
      })
      .catch(() =>
        logger.warn('Circle tab release backups could not be listed'),
      )
  }
}
