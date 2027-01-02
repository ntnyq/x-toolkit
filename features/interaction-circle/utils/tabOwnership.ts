import { browser } from '#imports'
import { findCircleSource } from './route'
import {
  hasCircleTabRelease,
  releaseCircleVisit,
  saveCircleTakeover,
} from './tabRelease'

/**
 * Ephemeral identity of this background instance. Never restore it from a
 * checkpoint, since a takeover can precede shutdown without a single write.
 */
export const circleWorkerId = crypto.randomUUID()

/**
 * One visit owns a single release permit. A timeout cancels verification,
 * while an issued document release stays exclusive until its promise settles.
 * @returns A single-use visit and its terminal signal for scans and retries.
 */
export function createCircleVisit() {
  const controller = new AbortController()
  // Retain the first document across timeouts, including the handoff to idle cleanup.
  let originalDocumentId: string | undefined
  // A retry must still match the browser snapshot that authorized the first release.
  let releaseSnapshot: CircleTabSnapshot | undefined
  let state:
    | { phase: 'creating' | 'owned' | 'protected' | 'revoked' | 'released' }
    | { phase: 'verifying'; token: symbol; documentId?: string }
    | { phase: 'releasing'; token: symbol } = { phase: 'creating' }

  function revoke() {
    if (!controller.signal.aborted) {
      state = { phase: 'revoked' }
      controller.abort()
    }
  }

  function bind() {
    if (state.phase === 'creating') {
      state = { phase: 'owned' }
    }
  }

  function identify(documentId: string) {
    if (originalDocumentId !== undefined && originalDocumentId !== documentId) {
      revoke()
    }

    if (!controller.signal.aborted) {
      originalDocumentId = documentId
    }

    return !controller.signal.aborted
  }

  function matchesRelease(tab: CircleTabSnapshot) {
    return (
      !releaseSnapshot
      || (tab.windowId === releaseSnapshot.windowId
        && tab.lastAccessed === releaseSnapshot.lastAccessed
        && tab.url === releaseSnapshot.url
        && tab.id === releaseSnapshot.id
        && !tab.pendingUrl
        && !tab.pinned
        && !tab.highlighted
        && !tab.discarded
        && (tab.status === undefined || tab.status === 'complete'))
    )
  }

  function verify() {
    if (state.phase !== 'owned' && state.phase !== 'protected') {
      return
    }

    const token = Symbol('circle verification')

    state = { phase: 'verifying', token }

    function cancel() {
      if (state.phase === 'verifying' && state.token === token) {
        state = { phase: 'protected' }
      }
    }

    return {
      cancel,
      authorize(documentId: string, released: boolean | undefined) {
        if (state.phase !== 'verifying' || state.token !== token) {
          return
        }

        if (released === true || !identify(documentId)) {
          revoke()
        } else if (released === undefined) {
          cancel()
        } else {
          state.documentId = documentId
        }
      },
      confirm(documentId: string, tab?: CircleTabSnapshot) {
        if (
          state.phase !== 'verifying'
          || state.token !== token
          || !state.documentId
        ) {
          return false
        }

        if (state.documentId !== documentId || (tab && !matchesRelease(tab))) {
          revoke()

          return false
        }

        releaseSnapshot ??= tab
        state = { phase: 'releasing', token }

        return true
      },
      settle(released: boolean) {
        if (state.phase !== 'releasing' || state.token !== token) {
          return
        }

        if (released) {
          state = { phase: 'released' }
          controller.abort()
        } else {
          state = { phase: 'protected' }
        }
      },
    }
  }

  return {
    bind,
    identify,
    matchesRelease,
    revoke,
    verify,
    /**
     * Distinguish loss of ownership from successful release on the same signal.
     */
    get isRevoked() {
      return state.phase === 'revoked'
    },
    signal: controller.signal,
  }
}

/**
 * A browser snapshot may omit addresses when tab access is restricted.
 */
export type CircleTabSnapshot = Partial<
  Pick<
    Parameters<Parameters<typeof browser.tabs.onUpdated.addListener>[0]>[2],
    | 'id'
    | 'url'
    | 'pendingUrl'
    | 'status'
    | 'active'
    | 'incognito'
    | 'highlighted'
    | 'pinned'
    | 'discarded'
    | 'windowId'
    | 'lastAccessed'
  >
>

/**
 * Recovered tabs have already navigated. An active snapshot also revokes
 * ownership if the activation event was missed during startup.
 * @param change - Fields reported by the update event.
 * @param change.url - New address, including same-document route changes.
 * @param change.status - Loading state, including reloads at the same address.
 * @param change.pinned - Pinning indicates user control even if later reversed.
 * @param change.discarded - Discarding invalidates the original document.
 * @param tab - Current browser snapshot for the same tab.
 * @returns Whether further cleanup must stop.
 */
export function hasRecoveredTabChanged(
  change: {
    url?: string
    status?: string
    pinned?: boolean
    discarded?: boolean
  },
  tab?: CircleTabSnapshot,
) {
  return (
    change.url !== undefined
    || change.status === 'loading'
    || !!tab?.active
    || !!tab?.incognito
    || !!change.pinned
    || !!change.discarded
    || !!tab?.pinned
    || !!tab?.highlighted
    || !!tab?.discarded
  )
}

/**
 * @param tab - Snapshot of the committed and pending destinations.
 * @param url - Expected marked address.
 * @param allowPlaceholder - Defer blank-page classification to the live visit or lookup.
 * @returns Whether either address conflicts with the original visit.
 */
export function hasCircleAddressChanged(
  tab: CircleTabSnapshot,
  url: string,
  allowPlaceholder = false,
) {
  return !!(
    (tab.url
      && tab.url !== url
      && (!allowPlaceholder || tab.url !== 'about:blank'))
    || (tab.pendingUrl && tab.pendingUrl !== url)
  )
}

/**
 * Observe both sides of a replacement and recreation at the original URL.
 * @param invalidate - Revoke any affected visit even between release attempts.
 * @returns A disposer for this observation interval.
 */
export function watchCircleTabChanges(invalidate: (id: number) => void) {
  const onCreated = ({ id }: CircleTabSnapshot) => {
    if (id !== undefined) {
      invalidate(id)
    }
  }
  const onReplaced = (added: number, removed: number) => {
    invalidate(added)
    invalidate(removed)
  }
  const onHighlighted = ({ tabIds }: { tabIds: number[] }) => {
    tabIds.forEach(invalidate)
  }

  browser.tabs.onCreated?.addListener(onCreated)
  browser.tabs.onReplaced?.addListener(onReplaced)
  browser.tabs.onDetached?.addListener(invalidate)
  browser.tabs.onRemoved?.addListener(invalidate)
  browser.tabs.onHighlighted?.addListener(onHighlighted)

  return () => {
    browser.tabs.onCreated?.removeListener(onCreated)
    browser.tabs.onReplaced?.removeListener(onReplaced)
    browser.tabs.onDetached?.removeListener(invalidate)
    browser.tabs.onRemoved?.removeListener(invalidate)
    browser.tabs.onHighlighted?.removeListener(onHighlighted)
  }
}

/**
 * Share evidence across recovery, collection and clear retries. Before a
 * checkpoint is known, retain only a marked X address or a permanent refusal.
 * @returns A registry with listeners scoped to each operation.
 */
export function createCircleTabOwnership() {
  const observations = new Map<number, string | null>()
  const liveVisits = new Map<number, ReturnType<typeof createCircleVisit>>()
  const visitsByTab = new Map<
    number,
    Map<string, ReturnType<typeof createCircleVisit>>
  >()

  // Ignore late failures only for operations overlapping an onRemoved event.
  // Do not accumulate unrelated closed tab IDs over the worker's lifetime.
  const removed = new Set<number>()
  let operations = 0
  let idle: { stop: () => void } | undefined
  let snapshotMissing = false

  function acquire(
    id: number,
    url: string,
    created?: ReturnType<typeof createCircleVisit>,
  ) {
    const visits =
      visitsByTab.get(id)
      ?? new Map<string, ReturnType<typeof createCircleVisit>>()
    const visit = visits.get(url) ?? created ?? createCircleVisit()

    visits.set(url, visit)
    visitsByTab.set(id, visits)
    visit.bind()

    if (has(id, url)) {
      visit.revoke()
    }

    return visit
  }

  function has(id: number, url: string) {
    const observed = observations.get(id)

    return (
      removed.has(id)
      || (observed !== undefined && observed !== url)
      || !!visitsByTab.get(id)?.get(url)?.signal.aborted
    )
  }

  // Idle listeners belong to pending visits, independent of the startup,
  // scan or clear that left them behind. Stop after the final visit retires.
  function retire(id: number, url: string) {
    const registered = visitsByTab.get(id)

    registered?.get(url)?.revoke()
    registered?.delete(url)

    if (!registered?.size) {
      visitsByTab.delete(id)
    }

    if (!visitsByTab.size) {
      idle?.stop()
      idle = undefined
    }
  }

  function protectPending(id: number) {
    const address = observations.get(id)

    if (address === undefined) {
      return
    }

    for (const url of visitsByTab.get(id)?.keys() ?? []) {
      if (address !== url) {
        releaseCircleVisit(id, url)
        retire(id, url)
      }
    }
  }

  function track(
    id: number,
    url: string,
    created?: ReturnType<typeof createCircleVisit>,
  ) {
    // An onRemoved event can precede both the snapshot and a failed status
    // commit. Persist its exact visit before the operation drops the tab ID.
    if (has(id, url)) {
      releaseCircleVisit(id, url)
      retire(id, url)

      return
    }

    // The timed-out lookup may have returned before the pending write finished.
    if (hasCircleTabRelease(id, url)) {
      retire(id, url)

      return
    }

    acquire(id, url, created)
    idle ??= watch(true)
  }

  function revoke(id: number) {
    const needsSessionGuard =
      snapshotMissing && !liveVisits.has(id) && !visitsByTab.has(id)

    liveVisits.get(id)?.revoke()
    observations.set(id, null)
    protectPending(id)

    // Registered visits already received document-specific guards. Keep an
    // ID-wide guard only when the checkpoint has not been identified yet.
    if (needsSessionGuard) {
      saveCircleTakeover(id, null)
    }
  }

  function watch(onlyPending = false) {
    if (!onlyPending) {
      operations++
    }

    let stopped = false
    const activated = new Set<number>()
    const remember = ({ tabId }: { tabId: number }) => {
      if (onlyPending && !visitsByTab.has(tabId)) {
        return
      }

      activated.add(tabId)
      revoke(tabId)
    }
    // Keep observing identity changes during retry delays and idle recovery.
    // A new scan's own creation event precedes registration of its live visit.
    const invalidate = (id: number) => {
      if (
        liveVisits.has(id)
        || visitsByTab.has(id)
        || (!onlyPending && snapshotMissing && !removed.has(id))
      ) {
        revoke(id)
      }
    }
    // Live visits track their own initial load. Recovered tabs lose ownership
    // on any navigation, even while queued or sleeping between two attempts.
    const navigate = (
      id: number,
      change: Parameters<typeof hasRecoveredTabChanged>[0],
      tab?: CircleTabSnapshot,
    ) => {
      // A transient change can disappear before the next direct lookup.
      const live = liveVisits.get(id)

      if (live) {
        if (
          change.pinned
          || change.discarded
          || (tab && !live.matchesRelease(tab))
        ) {
          revoke(id)
        }

        return
      }

      if (
        (onlyPending && !visitsByTab.has(id))
        || observations.get(id) === null
      ) {
        return
      }

      const pending = visitsByTab.get(id)

      if (
        hasRecoveredTabChanged(change, tab)
        || (tab
          && pending
          && Array.from(pending.values()).some(
            visit => !visit.matchesRelease(tab),
          ))
      ) {
        revoke(id)

        return
      }

      const address = tab?.url || tab?.pendingUrl

      if (tab && address) {
        const expected = observations.get(id) ?? address
        const marked =
          expected.startsWith('https://x.com/')
          && findCircleSource(expected.slice(expected.indexOf('#')))

        if (marked && !hasCircleAddressChanged(tab, expected)) {
          observations.set(id, expected)
          protectPending(id)

          if (snapshotMissing) {
            saveCircleTakeover(id, expected)
          }
        } else {
          revoke(id)
        }
      }
    }

    browser.tabs.onActivated?.addListener(remember)
    browser.tabs.onUpdated?.addListener(navigate)
    const stopChanges = watchCircleTabChanges(invalidate)

    return {
      activated,
      stop() {
        if (stopped) {
          return
        }

        stopped = true

        if (!onlyPending) {
          operations--

          if (!operations) {
            removed.clear()
          }
        }

        browser.tabs.onUpdated?.removeListener(navigate)
        stopChanges()
        browser.tabs.onActivated?.removeListener(remember)
      },
    }
  }

  return {
    acquire,
    has,
    watch,
    track,
    retire,
    // The worker can stop before the first database open or snapshot settles.
    // Persist takeovers immediately during that interval, including retries.
    beginRecovery() {
      snapshotMissing = true
    },
    // If neither read returned document keys, keep the refusal scoped to
    // the current browser session. A worker restart must not erase it.
    preserve(missing = false) {
      snapshotMissing ||= missing

      for (const [id, address] of observations) {
        if (!liveVisits.has(id)) {
          saveCircleTakeover(id, address)
        }
      }
    },
    recovered() {
      snapshotMissing = false
    },
    // The creator observed all events before tabs.create resolved. Discard
    // the generic classification of the initial load, retaining its verdict
    // when ownership passes back to recovery.
    beginVisit(id: number, visit: ReturnType<typeof createCircleVisit>) {
      // During a failed snapshot, initial loading events can precede tabs.create.
      // The creator's own listener already captured genuine activation.
      if (snapshotMissing && observations.has(id)) {
        saveCircleTakeover(id, false)
      }

      observations.delete(id)

      // A reused ID cannot transfer an older document's authorization.
      for (const previous of visitsByTab.get(id)?.values() ?? []) {
        previous.revoke()
      }

      liveVisits.get(id)?.revoke()
      liveVisits.set(id, visit)
      visit.bind()

      if (removed.has(id)) {
        visit.revoke()
      }
    },
    endVisit(id: number, visit: ReturnType<typeof createCircleVisit>) {
      if (liveVisits.get(id) !== visit) {
        return
      }

      liveVisits.delete(id)

      if (visit.signal.aborted) {
        observations.set(id, null)
      }
    },
    forget(id: number) {
      if (operations) {
        removed.add(id)
      }

      saveCircleTakeover(id, false)

      liveVisits.get(id)?.revoke()

      if (visitsByTab.has(id)) {
        // A later status retry may run after the removal event is gone and
        // both tab lookup APIs are unavailable. Retire the checkpoint too.
        observations.set(id, null)
        protectPending(id)
      }

      observations.delete(id)
    },
  }
}

/**
 * Capture activation before creation and throughout retries.
 * @template T - Operation result.
 * @param operation - Work sharing one activation interval.
 * @param ownership - Registry retained across failed operations.
 * @returns The result after removing temporary listeners.
 */
export async function withCircleActivations<T>(
  operation: (activated: ReadonlySet<number>) => Promise<T>,
  ownership: ReturnType<typeof createCircleTabOwnership>,
) {
  const { activated, stop } = ownership.watch()

  try {
    return await operation(activated)
  } finally {
    stop()
  }
}
