import { browser } from '#imports'
import { logger } from '~/utils/logger'
import { findCircleSource } from './route'
import {
  getReleaseKey,
  persistCircleReleases,
  pruneReleaseBackups,
  readCircleTabRelease,
  RELEASE_AREAS,
  RELEASE_TRANSACTION_TIMEOUT_MS,
  removeBackup,
  saveReleaseBackup,
  TAKEOVER_PREFIX,
  writeSessionGuard,
} from './tabPersistence'
import { scheduleReleaseRetry } from './tabRetry'
import { withCircleDeadline } from './transactions'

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
 * Simultaneous lookups share a lifetime only for the same original visit.
 */
const lookups = new Map<string, { readers: number; address?: string | null }>()

/**
 * @param tabId - Original browser tab.
 * @param url - Original marked route, omitted when a missing snapshot hides it.
 * @returns A generation scoped to a marked visit or to the current tab lifetime.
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
    // Parallel session reads can both see an empty key. Merge the observations
    // synchronously within this tab lifetime before either write can win.
    observe(address: string | null) {
      if (visit.address === undefined) {
        visit.address = address
      } else if (visit.address !== address) {
        visit.address = null
      }

      return visit.address
    },
    finish() {
      visit.readers--

      if (!visit.readers && isCurrent()) {
        lookups.delete(key)
      }
    },
  }
}

/**
 * Coalesce simultaneous storage failures into one recovery index scan.
 */
const unresolved = new Map<number, CircleObservation>()

/**
 * Identity ties a pending observation to one browser tab lifetime.
 */
interface CircleObservation {
  /**
   * Shared by repeated notifications until removal invalidates the tab ID.
   */
  lifetime: symbol
  /**
   * A different address revokes the visit. Null revokes every address.
   */
  address: string | null
  /**
   * A restored session replica needs no further writes during a database outage.
   */
  saved: boolean
}

/**
 * Keep failed observations until a complete snapshot or tab removal.
 */
const observations = new Map<number, CircleObservation>()
/**
 * Late browser replies revoke only the original visit, even after tab reuse.
 */
const refusedVisits = new Map<string, CircleRelease>()

/**
 * Match observations to existing checkpoints without trusting the current tab URL.
 * Only exact visit keys survive beyond the browser session.
 */
async function recordUnresolvedVisits() {
  // Snapshot before awaiting the database. A failed batch cannot consume
  // evidence received by the next one while this transaction is pending.
  const batch = new Map(unresolved)
  const pending = new Map(refusedVisits)

  unresolved.clear()
  refusedVisits.clear()
  await persistVisits(batch, pending)
}

/**
 * @param batch - Session observations awaiting an exact checkpoint match.
 * @param pending - Revoked documents still awaiting a durable commit.
 */
async function persistVisits(
  batch: Map<number, CircleObservation>,
  pending: Map<string, CircleRelease>,
) {
  const ids = new Set(Array.from(pending.values(), visit => visit.tabId))

  function isRefused(id: number, url: string) {
    const observation = batch.get(id)

    if (
      observation
      && observations.get(id)?.lifetime === observation.lifetime
      && observation.address !== url
    ) {
      return true
    }

    if (!ids.has(id)) {
      return false
    }

    const key = getReleaseKey(id, url)

    return pending.has(key) && pending.get(key) === releases.get(key)
  }

  const matched: [string, number, string][] = []

  const persist = (signal: AbortSignal) =>
    persistCircleReleases(signal, isRefused, matched)

  try {
    await withCircleDeadline(RELEASE_TRANSACTION_TIMEOUT_MS, async signal => {
      try {
        await persist(signal)
      } catch (error) {
        // Before a snapshot yields matches there is no failing record to
        // isolate. Retry the entire read once within the original deadline.
        if (
          signal.aborted
          || (matched.length
            && (!pending.size || pending.size + batch.size > 1))
        ) {
          throw error
        }

        matched.length = 0
        await persist(signal)
      }
    })

    for (const [id, observation] of batch) {
      if (observations.get(id) === observation) {
        observations.delete(id)
      }
    }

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
  } catch {
    // Preserve exact matches before a split can lose access to the snapshot.
    // Transfer each observation to document-specific retries only once.
    const resolved = new Set<number>()

    for (const [, id, url] of matched) {
      const observation = batch.get(id)

      if (
        observation
        && observations.get(id)?.lifetime === observation.lifetime
        && observation.address !== url
      ) {
        resolved.add(id)
        const key = getReleaseKey(id, url)

        if (!hasCircleTabRelease(id, url)) {
          protectCircleTabRelease(id, url)
        }

        const release = releases.get(key)

        if (release) {
          pending.set(key, release)
        }
      }
    }

    for (const id of resolved) {
      // A newer observation may also revoke a previously allowed address.
      if (observations.get(id) === batch.get(id)) {
        observations.delete(id)
      }

      batch.delete(id)
    }

    // Split aborted writes so a single failing checkpoint cannot roll back
    // healthy visits on every retry. A failed snapshot needs only one retry.
    if (matched.length && pending.size + batch.size > 1) {
      const middle = Math.ceil((batch.size + pending.size) / 2)
      const split = Math.max(0, middle - batch.size)
      const guards = [...batch]
      const visits = [...pending]

      await Promise.all([
        persistVisits(
          new Map(guards.slice(0, middle)),
          new Map(visits.slice(0, split)),
        ),
        persistVisits(
          new Map(guards.slice(middle)),
          new Map(visits.slice(split)),
        ),
      ])

      return
    }

    if (resolved.size) {
      for (const [key, release] of pending) {
        queueVisit(key, release)
      }
    }

    for (const [id, observation] of batch) {
      if (observations.get(id) !== observation) {
        continue
      }

      const lookup = beginCircleTabLookup(id)

      browser.tabs
        .get(id)
        .then(({ url }) => {
          if (
            lookup.isCurrent()
            && observations.get(id) === observation
            && url !== observation.address
            && url?.startsWith('https://x.com/')
            && findCircleSource(url.slice(url.indexOf('#')))
            && !hasCircleTabRelease(id, url)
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
 * @param tabId - Current owner of the overlapping session writes.
 * @param address - Latest guard to restore in session storage and IndexedDB.
 */
async function repairSessionGuard(tabId: number, address: string | null) {
  const observation = queueCircleTakeover(tabId, address)

  await saveCircleTakeover(tabId, observation.address, observation)
}

/**
 * @param tabId - Tab observed before its checkpoint could be read.
 * @param address - Observed marked address, null for a refusal or false on removal.
 * @param retry - Existing observation already queued for database recovery.
 */
export async function saveCircleTakeover(
  tabId: number,
  address: string | null | false,
  retry?: CircleObservation,
) {
  const key = TAKEOVER_PREFIX + tabId

  if (address === false) {
    lookups.delete(key)
    unresolved.delete(tabId)
    observations.delete(tabId)
    await writeSessionGuard(tabId, false, () => true, repairSessionGuard)

    return
  }

  const lookup = beginCircleTabLookup(tabId)
  const observed = lookup.observe(address)
  let saved = false

  try {
    saved = await writeSessionGuard(
      tabId,
      observed,
      lookup.isCurrent,
      repairSessionGuard,
    )
  } catch {
    logger.warn('Circle session takeover could not be updated')
  } finally {
    if (retry && saved && lookup.isCurrent()) {
      retry.saved = true
    } else if (!retry && lookup.isCurrent() && !saved) {
      queueCircleTakeover(tabId, observed)
    }

    lookup.finish()
  }
}

/**
 * Persist a refusal against existing checkpoints without waiting for extension
 * storage. Overlapping observations share one transaction and a refusal wins.
 * @param tabId - Browser tab with pending visits.
 * @param address - Only this marked address may still match, or null after takeover.
 * @returns The token shared by session retries and the next checkpoint snapshot.
 */
function queueCircleTakeover(tabId: number, address: string | null) {
  scheduleTakeoverWrite()

  const previous = observations.get(tabId)
  const observation = {
    lifetime: previous?.lifetime ?? Symbol('circle tab lifetime'),
    saved: false,
    address: previous && previous.address !== address ? null : address,
  }

  observations.set(tabId, observation)
  unresolved.set(tabId, observation)
  scheduleReleaseRetry(() => {
    if (observations.get(tabId) !== observation) {
      return false
    }

    scheduleTakeoverWrite()
    unresolved.set(tabId, observation)

    if (!observation.saved) {
      saveCircleTakeover(tabId, observation.address, observation)
    }

    return true
  })

  return observation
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
 * @param tabId - Tab whose checkpoint was deleted or durably released.
 * @param url - Original marked route.
 */
export function retireCircleTabRelease(tabId: number, url: string) {
  const key = getReleaseKey(tabId, url)

  releases.delete(key)
  committedReleases.delete(key)
  // Retire only the exact visit. An old checkpoint may commit after the
  // same ID has started saving a different visit's session guard.
  lookups.delete(key)

  for (const area of RELEASE_AREAS) {
    removeBackup(area, key)
  }
}

/**
 * Start both independent writes before waiting for any IndexedDB transaction.
 * @param tabId - Tab whose original visit must no longer be polled.
 * @param url - Original document URL, including the scan marker.
 * @returns A callback to retire the backup only after IndexedDB commits.
 */
export function protectCircleTabRelease(tabId: number, url: string) {
  const key = getReleaseKey(tabId, url)
  const token: CircleRelease = { tabId, url, saved: new Set() }

  committedReleases.delete(key)

  releases.set(key, token)
  scheduleReleaseRetry(() => {
    if (releases.get(key) !== token) {
      return false
    }

    for (const area of RELEASE_AREAS) {
      if (!token.saved.has(area)) {
        saveReleaseBackup(area, key, token, key => releases.has(key))
      }
    }

    queueVisit(key, token)

    return true
  })

  for (const area of RELEASE_AREAS) {
    saveReleaseBackup(area, key, token, key => releases.has(key))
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
  }

  pruneReleaseBackups(key => {
    live ??= new Set(pending.map(run => getReleaseKey(run.tabId, run.url)))

    return !releases.has(key) && !live.has(key)
  })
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
  return readCircleTabRelease(
    key => releases.has(key) || committedReleases.has(key),
    tabId,
    url,
    recovered,
  )
}
