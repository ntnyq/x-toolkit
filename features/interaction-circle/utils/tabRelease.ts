import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { createDeferred } from '@ntnyq/utils'
import { browser } from '#imports'
import { logger } from '~/utils/logger'
import { getCircleDatabase } from './database'
import { findCircleSource } from './route'
import { runCircleTransaction, withCircleDeadline } from './transactions'

/**
 * Session storage survives worker restarts even when local storage is full.
 */
const RELEASE_AREAS = ['local', 'session'] as const

/**
 * Namespace for document fingerprints in extension storage.
 */
const RELEASE_PREFIX = 'circleReleased:'
/**
 * Protect the document synchronously and distinguish outstanding backup writes.
 */
const releases = new Map<string, CircleRelease>()

/**
 * One instance per refusal. Completion of an older write cannot retire its replacement.
 */
interface CircleRelease {
  /**
   * Original browser tab, scoped to the marked URL.
   */
  tabId: number
  /**
   * Exact address retained in memory until the release commits.
   */
  url: string
  /**
   * Avoid rewriting a healthy backup during a prolonged database outage.
   */
  saved: Set<(typeof RELEASE_AREAS)[number]>
}

/**
 * Even after a successful write, an older snapshot may still be verifying this tab.
 */
const committedReleases = new Set<string>()

/**
 * Browser tab IDs are unique only within a session. Use this guard when
 * a failed snapshot prevents matching an observed takeover to its document.
 */
const TAKEOVER_PREFIX = 'circleTakeover:'

/**
 * Simultaneous lookups share a lifetime only for the same original visit.
 */
const lookups = new Map<string, { readers: number }>()

/**
 * @param tabId - Original browser tab.
 * @param url - Original marked route, omitted when a missing snapshot hides it.
 * @returns A check invalidated by a committed clear, and a matching cleanup.
 */
export function beginCircleTabLookup(tabId: number, url?: string) {
  const key =
    url === undefined ? TAKEOVER_PREFIX + tabId : getReleaseKey(tabId, url)
  const visit = lookups.get(key) ?? { readers: 0 }

  visit.readers++
  lookups.set(key, visit)
  const isCurrent = () => lookups.get(key) === visit

  return {
    isCurrent,
    finish() {
      visit.readers--

      if (!visit.readers && isCurrent()) {
        lookups.delete(key)
      }
    },
  }
}

/**
 * Independent keys prevent a delayed address observation from undoing a refusal.
 */
const OBSERVED_PREFIX = 'circleObserved:'

/**
 * Coalesce simultaneous storage failures into one recovery index scan.
 */
const unresolved = new Map<number, string | null>()
/**
 * Late browser replies revoke only the original visit, even after tab reuse.
 */
const refusedVisits = new Map<string, CircleRelease>()
/**
 * Retry failed guards while the worker is alive, including periods without commands.
 * Each attempt has a shorter transaction deadline than the retry interval.
 */
const RELEASE_RETRY_MS = 5000
/**
 * Limit repeated writes during persistent failures to once per minute.
 */
const MAX_RELEASE_RETRY_MS = 60_000
/**
 * Reset the delay after the last pending release is persisted or cleared.
 */
let retryDelayMs = RELEASE_RETRY_MS
/**
 * Bound a stalled release index scan or transaction.
 */
const RELEASE_TRANSACTION_TIMEOUT_MS = 3000
/**
 * A single wakeup batches all visits whose release has not committed.
 */
let retryTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Recheck the original token on every attempt. Committed or cleared visits
 * leave the queue even if an earlier storage write is still outstanding.
 */
function scheduleReleaseRetry() {
  if (!releases.size) {
    retryDelayMs = RELEASE_RETRY_MS
    clearTimeout(retryTimer)
    retryTimer = undefined

    return
  }

  if (retryTimer !== undefined) {
    return
  }

  retryTimer = setTimeout(() => {
    retryTimer = undefined
    retryDelayMs = Math.min(MAX_RELEASE_RETRY_MS, retryDelayMs * 2)
    retryCircleReleases()
  }, retryDelayMs)
}

/**
 * Retry all pending guards together without starting a new tab verification.
 */
function retryCircleReleases() {
  for (const [key, release] of releases) {
    for (const area of RELEASE_AREAS) {
      if (!release.saved.has(area)) {
        saveReleaseBackup(area, key, release)
      }
    }

    queueVisit(key, release)
  }

  scheduleReleaseRetry()
}

/**
 * Milliseconds before a silent session write needs an independent backup.
 */
const TAKEOVER_WRITE_TIMEOUT_MS = 100

/**
 * Match observations to existing checkpoints without trusting the current tab URL.
 * Only exact visit keys survive beyond the browser session.
 */
async function recordUnresolvedVisits() {
  // Snapshot before awaiting the database. A failed batch cannot consume
  // evidence received by the next one while this transaction is pending.
  const batch = new Map(unresolved)
  const pending = new Map(refusedVisits)
  const ids = new Set(Array.from(pending.values(), visit => visit.tabId))

  unresolved.clear()
  refusedVisits.clear()

  function isRefused(id: number, url: string) {
    if (batch.has(id) && batch.get(id) !== url) {
      return true
    }

    if (!ids.has(id)) {
      return false
    }

    const key = getReleaseKey(id, url)

    return pending.has(key) && pending.get(key) === releases.get(key)
  }

  const matched: [string, number, string][] = []

  async function persist(signal: AbortSignal) {
    const db = await getCircleDatabase()

    signal.throwIfAborted()
    const tx = db.transaction(
      ['runs', 'avatarTabs', 'releasedTabs'],
      'readwrite',
    )

    return runCircleTransaction(
      tx,
      async () => {
        const [runs, portraits] = await Promise.all([
          tx.objectStore('runs').index('recovery').getAll(),
          tx.objectStore('avatarTabs').getAllKeys(),
        ])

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

        await Promise.all(matched.map(key => store.put(true, key)))
      },
      signal,
    )
  }

  try {
    await withCircleDeadline(RELEASE_TRANSACTION_TIMEOUT_MS, async signal => {
      try {
        await persist(signal)
      } catch (error) {
        if (!pending.size || signal.aborted) {
          throw error
        }

        matched.length = 0
        await persist(signal)
      }
    })

    const recorded = new Set(
      matched.map(([, id, url]) => getReleaseKey(id, url)),
    )

    for (const [key, release] of pending) {
      if (releases.get(key) !== release) {
        continue
      }

      if (!recorded.has(key)) {
        // A complete snapshot proved that the original visit no longer exists.
        retireCircleTabRelease(release.tabId, release.url)
        continue
      }

      releases.delete(key)
      committedReleases.add(key)

      for (const area of RELEASE_AREAS) {
        removeBackup(area, key)
      }
    }

    scheduleReleaseRetry()
  } catch {
    // If only the write failed, back up the original visit even when the
    // browser conceals tab URLs. Never save bare tab IDs to local storage.
    for (const [, id, url] of matched) {
      if (!pending.has(getReleaseKey(id, url))) {
        protectCircleTabRelease(id, url)
      }

      batch.delete(id)
    }

    for (const [id, address] of batch) {
      const lookup = beginCircleTabLookup(id)

      browser.tabs
        .get(id)
        .then(({ url }) => {
          if (
            lookup.isCurrent()
            && url !== address
            && url?.startsWith('https://x.com/')
            && findCircleSource(url.slice(url.indexOf('#')))
          ) {
            protectCircleTabRelease(id, url)
          }
        })
        .catch(() => undefined)
        .finally(lookup.finish)
    }
  }
}

/**
 * @param tabId - Tab observed before its checkpoint could be read.
 * @param address - Observed marked address, null for a refusal or false on removal.
 */
export async function saveCircleTakeover(
  tabId: number,
  address: string | null | false,
) {
  const key = TAKEOVER_PREFIX + tabId
  const observed = OBSERVED_PREFIX + tabId
  const session = browser.storage.session

  if (address === false) {
    lookups.delete(key)
    unresolved.delete(tabId)
    await Promise.all([
      removeBackup('session', key),
      removeBackup('session', observed),
    ])

    return
  }

  try {
    if (session) {
      await withCircleDeadline(TAKEOVER_WRITE_TIMEOUT_MS, async signal => {
        if (address === null) {
          await session.set({ [key]: true })
        } else {
          const fingerprint = getReleaseKey(tabId, address)
          const previous = (await session.get(observed))[observed]

          signal.throwIfAborted()

          if (previous !== undefined && previous !== fingerprint) {
            await session.set({ [key]: true })
          } else {
            await session.set({ [observed]: fingerprint })
          }
        }
      })

      return
    }
  } catch {
    logger.warn('Circle session takeover could not be updated')
  }

  queueCircleTakeover(tabId, address)
}

/**
 * Persist a refusal against existing checkpoints without waiting for extension
 * storage. Overlapping observations share one transaction and a refusal wins.
 * @param tabId - Browser tab with pending visits.
 * @param address - Only this marked address may still match, or null after takeover.
 */
function queueCircleTakeover(tabId: number, address: string | null) {
  scheduleTakeoverWrite()

  unresolved.set(
    tabId,
    unresolved.has(tabId) && unresolved.get(tabId) !== address ? null : address,
  )
}

/**
 * @param tabId - Browser ID of the surrendered visit.
 * @param url - Exact checkpoint address including its original scan marker.
 */
export function releaseCircleVisit(tabId: number, url: string) {
  const key = getReleaseKey(tabId, url)

  if (committedReleases.has(key)) {
    return
  }

  if (!releases.has(key)) {
    protectCircleTabRelease(tabId, url)
  }

  queueVisit(key, releases.get(key)!)
}

/**
 * @param key - Document fingerprint to release.
 * @param release - Original visit and identity of this write attempt.
 */
function queueVisit(key: string, release: CircleRelease) {
  scheduleTakeoverWrite()
  refusedVisits.set(key, release)
}

/**
 * Schedule one transaction for all observations received in the same turn.
 */
function scheduleTakeoverWrite() {
  if (!unresolved.size && !refusedVisits.size) {
    queueMicrotask(() => {
      recordUnresolvedVisits().catch(() =>
        logger.warn('Circle takeover backup failed'),
      )
    })
  }
}

/**
 * @param tabId - Candidate browser tab.
 * @param url - Exact original visit, including its random marker.
 * @returns Whether a concurrent lookup revoked this visit during verification.
 */
export function hasCircleTabRelease(tabId: number, url: string) {
  const key = getReleaseKey(tabId, url)

  return releases.has(key) || committedReleases.has(key)
}

/**
 * @param tabId - Browser tab whose ownership ended.
 * @param url - Original route including the unique scan marker.
 * @returns A document-specific storage key without account or profile details.
 */
function getReleaseKey(tabId: number, url: string) {
  return (
    RELEASE_PREFIX
    + bytesToHex(sha256(utf8ToBytes(JSON.stringify([tabId, url]))))
  )
}

/**
 * @param area - Independent storage replica.
 * @param key - Backup whose checkpoint has been retired.
 */
async function removeBackup(area: (typeof RELEASE_AREAS)[number], key: string) {
  try {
    await browser.storage[area]?.remove(key)
  } catch {
    logger.warn('Circle tab release backup could not be removed')
  }
}

/**
 * @param area - Independent storage replica.
 * @param key - Document fingerprint to persist across worker restarts.
 * @param release - Only this generation receives credit for a successful write.
 */
async function saveReleaseBackup(
  area: (typeof RELEASE_AREAS)[number],
  key: string,
  release: CircleRelease,
) {
  try {
    const store = browser.storage[area]

    if (!store) {
      return
    }

    await store.set({ [key]: true })
    release.saved.add(area)

    // A clear or commit may have completed before this replica accepted the write.
    if (!releases.has(key)) {
      await removeBackup(area, key)
    }
  } catch {
    logger.warn('Circle tab release backup could not be saved')
  }
}

/**
 * @param tabId - Tab whose checkpoint was deleted or durably released.
 * @param url - Original marked route.
 */
export function retireCircleTabRelease(tabId: number, url: string) {
  const key = getReleaseKey(tabId, url)

  releases.delete(key)
  committedReleases.delete(key)
  lookups.delete(key)
  lookups.delete(TAKEOVER_PREFIX + tabId)
  scheduleReleaseRetry()

  for (const area of RELEASE_AREAS) {
    removeBackup(area, key)
  }
}

/**
 * Start both independent writes before waiting for any IndexedDB transaction.
 * @param tabId - Tab that must no longer be closed automatically.
 * @param url - Original document URL, including the scan marker.
 * @returns A callback to retire the backup only after IndexedDB commits.
 */
export function protectCircleTabRelease(tabId: number, url: string) {
  const key = getReleaseKey(tabId, url)
  const token: CircleRelease = { tabId, url, saved: new Set() }

  committedReleases.delete(key)

  releases.set(key, token)
  scheduleReleaseRetry()

  for (const area of RELEASE_AREAS) {
    saveReleaseBackup(area, key, token)
  }

  return () => {
    if (releases.get(key) === token) {
      retireCircleTabRelease(tabId, url)
    }
  }
}

/**
 * Retire orphan backups after recovery has committed expiration and release decisions.
 * @param pending - All remaining checkpoints across accounts before any new scans.
 */
export function pruneCircleTabReleases(
  pending: { tabId: number; url: string }[],
) {
  // Most startups have no backups. Hash the queue only if a replica has keys to compare.
  let live: Set<string> | undefined

  if (releases.size || lookups.size || committedReleases.size) {
    live = new Set(pending.map(run => getReleaseKey(run.tabId, run.url)))

    for (const registry of [releases, committedReleases, lookups]) {
      for (const key of registry.keys()) {
        if (!live.has(key) && !key.startsWith(TAKEOVER_PREFIX)) {
          registry.delete(key)
        }
      }
    }

    scheduleReleaseRetry()
  }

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
          if (!key.startsWith(RELEASE_PREFIX) || releases.has(key)) {
            continue
          }

          live ??= new Set(
            pending.map(run => getReleaseKey(run.tabId, run.url)),
          )

          if (!live.has(key)) {
            removeBackup(area, key)
          }
        }
      })
      .catch(() =>
        logger.warn('Circle tab release backups could not be listed'),
      )
  }
}

/**
 * @param tabId - Candidate verified by the current document.
 * @param url - Route captured before the original lookup.
 * @param recovered - Check session-only evidence if the creator no longer exists.
 * @returns True on the first positive replica, false only for confirmed absence,
 * or undefined when at least one read failed and no release was found.
 */
export async function isCircleTabReleased(
  tabId: number,
  url: string,
  recovered = true,
) {
  const key = getReleaseKey(tabId, url)

  if (releases.has(key) || committedReleases.has(key)) {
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
        || releases.has(key)
        || committedReleases.has(key)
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
      if (
        releases.has(key)
        || committedReleases.has(key)
        || results.includes(true)
      ) {
        return true
      }

      return results.includes(undefined) ? undefined : false
    }),
  ])
}
