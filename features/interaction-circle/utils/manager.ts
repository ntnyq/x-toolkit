import { createDeferred, raceWithSignal } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { CircleCaptureSignalSchema } from '~/schemas/interaction-circle/messages'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import {
  CIRCLE_SOURCES,
  MAX_CIRCLE_CLOCK_SKEW_MS,
} from '~/schemas/interaction-circle/model'
import { logger } from '~/utils/logger'
import { createCircleQueryScheduler } from './queryScheduler'
import {
  readAvatarTabs,
  readPendingCircleTabs,
  recordCircleTabRelease,
  removeAvatarTab,
  saveAvatarTab,
  saveCircle,
  saveCircleAvatar,
} from './repository'
import { findCircleSource, getCircleUrl } from './route'
import {
  beginCircleTabLookup,
  hasCircleTabRelease,
  isCircleTabReleased,
  protectCircleTabRelease,
  releaseCircleVisit,
  saveCircleTakeover,
} from './tabRelease'
import { withCircleDeadline } from './transactions'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'
import type { Viewer } from '~/schemas/shared/viewer'
import type { CircleTabOwnership } from '../types'
import type { CircleSourceRun } from './repository'

/**
 * Maximum sequential profile visits after a single timeline scan.
 */
const MAX_CIRCLE_PROFILE_VISITS = 5
/**
 * Bound individual scan operations without charging local storage time to the page.
 */
const CIRCLE_OPERATION_TIMEOUT_MS = 10000

/**
 * Limit tab creation and close late arrivals only after a fresh ownership check.
 * @param url - Unique route for the new tab.
 * @param signal - Active scan cancellation.
 * @param activated - Tabs shown while creation was pending.
 * @param ownership - Coordinate initial navigation with overlapping cleanup.
 * @returns The tab and its document binding, including navigation during creation.
 */
async function openCircleTab(
  url: string,
  signal: AbortSignal,
  activated: ReadonlySet<number>,
  ownership: CircleTabOwnership,
) {
  const visit = watchCircleNavigation(url, ownership)
  const creation = Promise.resolve().then(() =>
    browser.tabs.create({ active: false, url }),
  )

  try {
    const tab = await withCircleDeadline(
      CIRCLE_OPERATION_TIMEOUT_MS,
      () => creation,
      signal,
    )

    const { id } = tab

    visit.observe(tab)

    if (id === undefined) {
      visit.dispose()

      return
    }

    return {
      id,
      binding: createDocumentBinding(id, url, visit),
    }
  } catch (error) {
    // Keep watching while the browser finishes creating the tab. Once this
    // second deadline passes we no longer have a continuous activation history.
    withCircleActivations(async lateActivations => {
      const tab = await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        () => creation,
      )

      const { id } = tab

      visit.observe(tab)

      if (id === undefined || activated.has(id) || lateActivations.has(id)) {
        return
      }

      if (
        !(await retryCircleTabClose(
          id,
          url,
          lateActivations,
          createDocumentBinding(id, url, visit),
        ))
      ) {
        logger.warn('Late circle tab could not be verified or closed')
      }
    }, ownership)
      .catch(() => undefined)
      .finally(visit.dispose)

    throw error
  }
}

/**
 * A browser snapshot may omit addresses when tab access is restricted.
 */
type CircleTabSnapshot = Partial<
  Pick<
    Parameters<Parameters<typeof browser.tabs.onUpdated.addListener>[0]>[2],
    'id' | 'url' | 'pendingUrl' | 'status' | 'active' | 'incognito'
  >
>

/**
 * Distinguish the first target load from a second navigation, even before
 * tabs.create returns the ID. Only record updates that affect ownership.
 * @param url - Exact destination including the visit marker.
 * @param ownership - Registry shared with concurrently running cleanup.
 * @returns Navigation history scoped to the visit and a listener disposer.
 */
function watchCircleNavigation(url: string, ownership: CircleTabOwnership) {
  const loading = new Set<number>()
  const arrived = new Set<number>()
  const complete = new Set<number>()
  const observed = new Set<number>()
  const blank = new Set<number>()
  // Without tab URL access the browser can report a completed placeholder
  // before the first marked navigation. Permit only that explicit transition.
  const hiddenCompletion = new Set<number>()
  const replaced = new Set<number>()
  const controller = new AbortController()
  let target: number | undefined
  let identified = false
  let claimed = false

  function detach(id: number) {
    replaced.add(id)

    if (target === id) {
      controller.abort()
    }
  }

  // A snapshot describes the current document, not another loading event.
  function observe(tab: CircleTabSnapshot, id = target ?? tab.id) {
    if (id === undefined || (target !== undefined && id !== target)) {
      return
    }

    if (
      tab.active
      || tab.incognito
      || hasCircleAddressChanged(tab, url, true)
    ) {
      detach(id)

      return
    }

    if (tab.url === 'about:blank') {
      if (
        observed.has(id)
        || arrived.has(id)
        || complete.has(id)
        || identified
      ) {
        detach(id)
      }

      return
    }

    if (tab.url === url) {
      if (loading.has(id)) {
        hiddenCompletion.delete(id)
      }

      observed.add(id)

      if (tab.status === 'complete') {
        complete.add(id)
      }
    }
  }

  // URL and status updates may arrive separately. Once the first load has
  // completed, even a single loading event starts a different document.
  function update(
    id: number,
    change: { url?: string; status?: string },
    tab?: CircleTabSnapshot,
  ) {
    if (target !== undefined && target !== id) {
      return
    }

    if (
      hiddenCompletion.has(id)
      && (change.url !== undefined || change.status === 'loading')
    ) {
      if (change.url === url || tab?.url === url) {
        hiddenCompletion.delete(id)
      }

      // Let the normal initial-load tracker combine complementary events.
      // It rejects repeated loading or address updates, including reloads.
      if (
        observed.has(id)
        // An earlier identity probe can finish between loading and its
        // complementary URL. A claim or another load still ends this window.
        || (identified
          && (!loading.has(id)
            || change.url !== url
            || change.status === 'loading'))
        || claimed
        || (change.url !== undefined && change.url !== url)
      ) {
        detach(id)

        return
      }
    }

    if (
      change.status === 'complete'
      && change.url === undefined
      && tab
      && !tab.url
      && !identified
      && !claimed
      && !blank.has(id)
      && !loading.has(id)
      && !observed.has(id)
      && !arrived.has(id)
      && !complete.has(id)
    ) {
      observe(tab, id)
      hiddenCompletion.add(id)

      return
    }

    // A second unidentified completion cannot establish that the first
    // document was a placeholder. Do not claim the replacement.
    if (
      change.status === 'complete'
      && hiddenCompletion.has(id)
      && loading.has(id)
      && tab?.url !== url
      && !observed.has(id)
    ) {
      detach(id)

      return
    }

    // Attribute status-only events to the placeholder before recording
    // completion. A later blank after the target still revokes the visit.
    applyChange(
      id,
      change.url === undefined && tab?.url === 'about:blank' && change.status
        ? { ...change, url: tab.url }
        : change,
    )

    if (tab) {
      observe(tab, id)
    }
  }

  function applyChange(id: number, change: { url?: string; status?: string }) {
    const starting = change.status === 'loading'
    const address = change.url

    if (
      address === 'about:blank'
      && !identified
      && !observed.has(id)
      && !arrived.has(id)
      && !complete.has(id)
    ) {
      // A status-only loading event may precede the placeholder URL.
      loading.delete(id)

      if (change.status === 'complete') {
        blank.delete(id)
      } else {
        blank.add(id)
      }

      return
    }

    // A blank placeholder can finish in a separate status-only event.
    if (blank.has(id) && address === undefined && !identified) {
      if (change.status === 'complete') {
        blank.delete(id)
      }

      return
    }

    blank.delete(id)

    if (
      (observed.has(id) && starting && address === url)
      || (claimed && (starting || address !== undefined))
      || (identified
        && !loading.has(id)
        && !arrived.has(id)
        && (starting || address !== undefined))
      || (address !== undefined
        && (address !== url || arrived.has(id) || complete.has(id)))
      || (starting && (loading.has(id) || complete.has(id)))
    ) {
      detach(id)

      return
    }

    if (starting) {
      loading.add(id)
    }

    if (address !== undefined) {
      arrived.add(id)
    }

    if (change.status === 'complete') {
      complete.add(id)
    }
  }

  browser.tabs.onUpdated?.addListener(update)

  return {
    retire: ownership.retire,
    bind(id: number) {
      target = id
      ownership.beginVisit(id)

      if (replaced.has(id)) {
        controller.abort()
      }

      return controller.signal
    },
    awaitingAddress(id: number) {
      return hiddenCompletion.has(id) && loading.has(id) && !observed.has(id)
    },
    // Identification may precede the complementary URL or loading update.
    // A completed snapshot, like a complete event, ends the initial load.
    identified() {
      identified = true
    },
    // Once polling starts or ownership verification succeeds, even an
    // otherwise complementary update must not extend the existing claim.
    claim() {
      claimed = true
    },
    observe,
    dispose() {
      if (target !== undefined) {
        ownership.endVisit(target, controller.signal.aborted)
      }

      browser.tabs.onUpdated?.removeListener(update)
    },
  }
}

/**
 * Shared deadline for both tab reads, ownership verification and removal, in milliseconds.
 */
export const CIRCLE_CLEANUP_TIMEOUT_MS = 1000
/**
 * The browser cannot cancel an issued removal. Suppress duplicates until it settles.
 */
const removingTabIds = new Set<number>()
/**
 * Delay between top-frame polls in milliseconds.
 */
const CIRCLE_POLL_INTERVAL_MS = 650
/**
 * Bound each source to about five minutes of polling.
 */
const MAX_CIRCLE_POLL_ATTEMPTS = 460
/**
 * Stop after about twenty seconds without a valid response.
 */
const MAX_CIRCLE_SILENT_POLLS = 30
/**
 * Retry scrolling every sixth unanswered poll.
 */
const CIRCLE_SCROLL_RETRY_INTERVAL = 6

/**
 * Recovered tabs have already navigated. An active snapshot also revokes
 * ownership if the activation event was missed during startup.
 * @param change - Fields reported by the update event.
 * @param change.url - New address, including same-document route changes.
 * @param change.status - Loading state, including reloads at the same address.
 * @param tab - Current browser snapshot for the same tab.
 * @returns Whether further cleanup must stop.
 */
function hasRecoveredTabChanged(
  change: { url?: string; status?: string },
  tab?: CircleTabSnapshot,
) {
  return (
    change.url !== undefined
    || change.status === 'loading'
    || !!tab?.active
    || !!tab?.incognito
  )
}

/**
 * @param tab - Snapshot of the committed and pending destinations.
 * @param url - Expected marked address.
 * @param allowPlaceholder - Defer blank-page classification to the live visit or lookup.
 * @returns Whether either address conflicts with the original visit.
 */
function hasCircleAddressChanged(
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
 * Share evidence across recovery, collection and clear retries. Before a
 * checkpoint is known, retain only a marked X address or a permanent refusal.
 * @returns A registry with listeners scoped to each operation.
 */
export function createCircleTabOwnership() {
  const observations = new Map<number, string | null>()
  const liveVisits = new Set<number>()
  const pending = new Map<number, Set<string>>()
  // Ignore late failures only for operations overlapping an onRemoved event.
  // Do not accumulate unrelated closed tab IDs over the worker's lifetime.
  const removed = new Set<number>()
  let operations = 0
  let idle: { stop: () => void } | undefined
  let snapshotMissing = false

  // Idle listeners belong to pending visits, independent of the startup,
  // scan or clear that left them behind. Stop after the final visit retires.
  function retire(id: number, url: string) {
    const visits = pending.get(id)

    visits?.delete(url)

    if (!visits?.size) {
      pending.delete(id)
    }

    if (!pending.size) {
      idle?.stop()
      idle = undefined
    }
  }

  function protectPending(id: number) {
    const address = observations.get(id)

    if (address === undefined) {
      return
    }

    for (const url of pending.get(id) ?? []) {
      if (address !== url) {
        releaseCircleVisit(id, url)
        retire(id, url)
      }
    }
  }

  function track(id: number, url: string) {
    // An onRemoved event can precede both the snapshot and a failed status
    // commit. Persist its exact visit before the operation drops the tab ID.
    if (removed.has(id)) {
      releaseCircleVisit(id, url)
      retire(id, url)

      return
    }

    // The timed-out lookup may have returned before the pending write finished.
    if (hasCircleTabRelease(id, url)) {
      retire(id, url)

      return
    }

    const visits = pending.get(id) ?? new Set<string>()

    visits.add(url)
    pending.set(id, visits)
    protectPending(id)

    if (pending.size) {
      idle ??= watch(true)
    }
  }

  function revoke(id: number) {
    observations.set(id, null)
    protectPending(id)

    if (snapshotMissing && !liveVisits.has(id)) {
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
      if (onlyPending && !pending.has(tabId)) {
        return
      }

      activated.add(tabId)
      revoke(tabId)
    }
    // Live visits track their own initial load. Recovered tabs lose ownership
    // on any navigation, even while queued or sleeping between two attempts.
    const navigate = (
      id: number,
      change: { url?: string; status?: string },
      tab?: CircleTabSnapshot,
    ) => {
      if (
        (onlyPending && !pending.has(id))
        || liveVisits.has(id)
        || observations.get(id) === null
      ) {
        return
      }

      if (hasRecoveredTabChanged(change, tab)) {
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
        browser.tabs.onActivated?.removeListener(remember)
      },
    }
  }

  return {
    watch,
    track,
    retire,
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
    beginVisit(id: number) {
      // During a failed snapshot, initial loading events can precede tabs.create.
      // The creator's own listener already captured genuine activation.
      if (snapshotMissing && observations.has(id)) {
        saveCircleTakeover(id, false)
      }

      observations.delete(id)
      liveVisits.add(id)
    },
    endVisit(id: number, detached: boolean) {
      liveVisits.delete(id)

      if (detached) {
        observations.set(id, null)
      }
    },
    has(id: number, url: string) {
      const observed = observations.get(id)

      return removed.has(id) || (observed !== undefined && observed !== url)
    },
    forget(id: number) {
      if (operations) {
        removed.add(id)
      }

      saveCircleTakeover(id, false)

      if (pending.has(id)) {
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
  ownership: CircleTabOwnership,
) {
  const { activated, stop } = ownership.watch()

  try {
    return await operation(activated)
  } finally {
    stop()
  }
}

/**
 * A failed lookup alone does not establish that the user closed a tab.
 * @param tabId - Browser-assigned tab ID.
 * @param url - Expected target of any pending navigation.
 * @param signal - Prevent fallback queries after cancellation or timeout.
 * @param binding - Track completion even when only a fallback snapshot is available.
 * @param retire - Stop observing the exact visit on a late refusal.
 * @returns An inactive tab, a confirmed loss of ownership, or a retryable lookup error.
 */
async function readCircleTab(
  tabId: number,
  url: string,
  signal: AbortSignal,
  binding?: ReturnType<typeof createDocumentBinding>,
  retire = binding?.retire,
) {
  const lookup = beginCircleTabLookup(tabId, url)

  try {
    const tab = await browser.tabs.get(tabId).catch(() => undefined)
    let current = tab

    if (!current) {
      // Never start a second lookup after cancellation or a committed clear.
      if (signal.aborted || !lookup.isCurrent()) {
        return 'error'
      }

      try {
        current = (await browser.tabs.query({})).find(item => item.id === tabId)
      } catch {
        return 'error'
      }
    }

    if (!lookup.isCurrent()) {
      return 'detached'
    }

    if (
      !current
      || current.active
      || current.incognito
      || hasCircleAddressChanged(
        current,
        url,
        !!binding || current.status === 'loading' || !!current.pendingUrl,
      )
    ) {
      // A successful full query also proves absence. Its late result can
      // surrender the original visit, but can never authorize removal.
      if (signal.aborted) {
        if (current) {
          binding?.observe(current)
        }

        releaseCircleVisit(tabId, url)
        retire?.(tabId, url)
      }

      return 'detached'
    }

    // Only a direct, timely lookup can authorize a close or a write.
    if (!signal.aborted) {
      binding?.observe(current)
    }

    return tab ?? 'error'
  } finally {
    lookup.finish()
  }
}

/**
 * Stop waiting for the top frame on timeout or cancellation. Late replies are ignored.
 * @param reply - Pending message to the temporary document.
 * @param timeoutMs - Remaining time for this poll in milliseconds.
 * @param signal - Cancellation for the current scan.
 * @returns The response, or undefined if the document has no receiver.
 * @throws When the deadline expires or the caller cancels the scan.
 */
async function waitForCircleReply(
  reply: Promise<unknown>,
  timeoutMs: number,
  signal: AbortSignal,
) {
  const timeout = createDeferred<never>()
  const timer = setTimeout(
    () => timeout.reject(new Error('Circle reply timed out')),
    timeoutMs,
  )

  try {
    const result = Promise.race([reply.catch(() => undefined), timeout.promise])

    return await raceWithSignal(result, signal)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A failed probe may have reached the old document. Only retry a known
 * missing receiver, never a lost response or an explicit refusal.
 * @param tabId - Newly created inactive tab.
 * @param url - Exact marked URL of this visit.
 * @param visit - Navigation history starting before creation.
 * @returns A per-visit lookup with a permanent refusal after ambiguity.
 */
function createDocumentBinding(
  tabId: number,
  url: string,
  visit: ReturnType<typeof watchCircleNavigation>,
) {
  const navigation = visit.bind(tabId)
  let probing = false
  let id: string | false | undefined

  async function identify(signal: AbortSignal) {
    if (navigation.aborted || probing) {
      return false as const
    }

    if (visit.awaitingAddress(tabId)) {
      return undefined
    }

    if (id !== undefined) {
      return id
    }

    // Mark the attempt before dispatch so cancellation cannot start a second probe.
    probing = true

    try {
      const response: unknown = await raceWithSignal(
        browser.tabs.sendMessage(
          tabId,
          {
            type: CIRCLE_MESSAGES.poll,
            marker: new URL(url).hash,
            url,
            identify: true,
          },
          { frameId: 0 },
        ),
        signal,
      )

      if (
        !signal.aborted
        && !navigation.aborted
        && typeof response === 'string'
        && v.is(v.pipe(v.string(), v.uuid()), response)
      ) {
        id = response
        visit.identified()
      } else {
        id = false
      }
    } catch (error) {
      if (
        !signal.aborted
        && error instanceof Error
        && /receiving end does not exist|no receiving end/i.test(error.message)
      ) {
        id = undefined
      } else {
        id = false
      }
    } finally {
      probing = false
    }

    // Keep the verified identity, but wait for the complementary target
    // address before allowing the caller to claim this document.
    return visit.awaitingAddress(tabId) ? undefined : id
  }

  return Object.assign(identify, {
    retire: visit.retire,
    claim: visit.claim,
    dispose: visit.dispose,
    observe: visit.observe,
    navigation,
  })
}

/**
 * Visit-specific evidence shared by lookups and their late replies.
 */
interface CircleCloseOptions {
  /**
   * Only the live creator may finish binding an early cancellation.
   */
  binding?: ReturnType<typeof createDocumentBinding>
  /**
   * Stop tracking this exact visit if a lookup outlives the attempt.
   */
  retire?: CircleTabOwnership['retire']
}

/**
 * Release only an untouched, inactive temporary document.
 * @param tabId - Browser-assigned tab ID.
 * @param url - Original route including the random fragment.
 * @param startupSignal - Shared deadline for all tabs during startup recovery.
 * @param options - Original document binding or pending visit registration.
 * @returns True when the tab is gone or the checkpoint has no valid ownership claim,
 * false for a transient failure.
 */
export async function closeCircleTab(
  tabId: number,
  url: string,
  startupSignal?: AbortSignal,
  options: CircleCloseOptions = {},
) {
  const { binding, retire = binding?.retire } = options

  if (binding?.navigation.aborted) {
    return true
  }

  if (startupSignal?.aborted || removingTabIds.has(tabId)) {
    return false
  }

  let marker: string

  try {
    marker = new URL(url).hash
  } catch {
    return true
  }

  // A checkpoint without a valid scan marker cannot establish ownership.
  if (!findCircleSource(marker)) {
    return true
  }

  const controller = new AbortController()
  const { signal } = controller
  const abort = () => controller.abort()
  const timer = setTimeout(abort, CIRCLE_CLEANUP_TIMEOUT_MS)
  let activated = false
  const onActivated = (info: { tabId: number }) => {
    if (info.tabId === tabId) {
      activated = true
      abort()
    }
  }

  // Chrome 111–115 need explicit cancellation forwarding instead of AbortSignal.any().
  startupSignal?.addEventListener('abort', abort, { once: true })
  browser.tabs.onActivated?.addListener(onActivated)

  // A durable release wins even if the receiver or the other replica stalls.
  let checked = false
  let released = false
  const detach = () => {
    released = true
    abort()
  }
  const onUpdated = (
    id: number,
    change: { url?: string; status?: string },
    tab?: CircleTabSnapshot,
  ) => {
    if (
      id === tabId
      && (hasRecoveredTabChanged(change, tab)
        || (tab && hasCircleAddressChanged(tab, url)))
    ) {
      detach()
    }
  }

  // Live visits already track the original load, including during identification.
  // Recovered documents have no initial load left to authorize.
  if (binding) {
    binding.navigation.addEventListener('abort', detach, { once: true })
  } else {
    browser.tabs.onUpdated?.addListener(onUpdated)
  }

  const backup = isCircleTabReleased(tabId, url, !binding).then(result => {
    checked = true

    if (result === true) {
      released = true
      abort()
    }

    return result
  })
  const hasRelease = async () => {
    if (!checked && !signal.aborted) {
      await raceWithSignal(backup, signal).catch(() => undefined)
    }

    return activated || released
  }

  try {
    let documentId: string | undefined

    for (const phase of ['verify', 'confirm'] as const) {
      const tab = await raceWithSignal(
        readCircleTab(tabId, url, signal, binding, retire),
        signal,
      )

      if (typeof tab === 'string') {
        return tab === 'detached' || (await hasRelease())
      }

      if (
        tab.pendingUrl
        || (tab.url === 'about:blank' && (binding || tab.status === 'loading'))
      ) {
        return await hasRelease()
      }

      if (phase === 'verify' && binding) {
        const initial = await binding(signal)

        if (!initial) {
          return initial === false || (await hasRelease())
        }

        documentId = initial
      }

      // The second reply must come from the same isolated document. Keep the
      // final confirmation after every storage and tab lookup.
      const reply: unknown = await raceWithSignal(
        browser.tabs.sendMessage(
          tabId,
          {
            type: CIRCLE_MESSAGES.poll,
            marker,
            url,
            verify: true,
            documentId,
            claim: phase === 'verify' && !!binding,
            confirm: phase === 'confirm',
          },
          { frameId: 0 },
        ),
        signal,
      )

      if (reply == null) {
        return await hasRelease()
      }

      if (
        typeof reply !== 'string'
        || !v.is(v.pipe(v.string(), v.uuid()), reply)
        || (documentId && reply !== documentId)
      ) {
        return true
      }

      documentId = reply
      binding?.claim()

      if (phase === 'verify') {
        const result = await raceWithSignal(backup, signal)

        if (result !== false) {
          return result === true
        }
      }
    }

    if (hasCircleTabRelease(tabId, url)) {
      return true
    }

    if (signal.aborted || removingTabIds.has(tabId)) {
      return false
    }

    const removal = browser.tabs.remove(tabId)

    removingTabIds.add(tabId)
    await raceWithSignal(
      removal.finally(() => removingTabIds.delete(tabId)),
      signal,
    )

    return true
  } catch {
    return await hasRelease()
  } finally {
    if (binding) {
      binding.navigation.removeEventListener('abort', detach)
    } else {
      browser.tabs.onUpdated?.removeListener(onUpdated)
    }

    browser.tabs.onActivated?.removeListener(onActivated)
    startupSignal?.removeEventListener('abort', abort)
    clearTimeout(timer)
  }
}

/**
 * Retry transient failures while the same activation and navigation history
 * remains available. Only the creator may authorize an unclaimed document.
 * @param tabId - Temporary browser tab.
 * @param url - Exact marked address.
 * @param ownership - Activation history for a live visit or all observations for a recovered tab.
 * @param binding - Identity retained through an early stop or late creation.
 * @returns True after removal or a definite loss of ownership.
 */
export async function retryCircleTabClose(
  tabId: number,
  url: string,
  ownership: Pick<CircleTabOwnership, 'has'>
    & Pick<CircleCloseOptions, 'retire'>,
  binding?: ReturnType<typeof createDocumentBinding>,
) {
  // Cancelled visits can still be on the initial blank page. Give them
  // three poll intervals, and retry a recovered checkpoint once.
  const attempts = binding ? 4 : 2

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) {
      await new Promise(resolve => setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS))
    }

    if (
      ownership.has(tabId, url)
      || (await closeCircleTab(tabId, url, undefined, {
        binding,
        retire: ownership.retire,
      }))
    ) {
      return true
    }
  }

  return false
}

/**
 * @param tabId - ID returned by tabs.create.
 * @param url - Expected route of this visit.
 * @param binding - Identity of the initial document.
 * @param activated - Tabs activated since the scan began.
 * @param retry - Retain the binding after cancellation or a failed checkpoint.
 * @returns Whether cleanup has finished for this visit.
 */
async function closeCreatedTab(
  tabId: number,
  url: string,
  binding: ReturnType<typeof createDocumentBinding> | undefined,
  activated: ReadonlySet<number>,
  retry: boolean,
) {
  if (retry) {
    return retryCircleTabClose(tabId, url, activated, binding)
  }

  return (
    activated.has(tabId) || closeCircleTab(tabId, url, undefined, { binding })
  )
}

/**
 * Give loading documents two more poll intervals to register their receivers.
 * @param ownerId - Account whose checkpoints are about to be deleted.
 * @param ownership - Evidence retained across recovery, cancellation and failed clears.
 */
export async function retryCircleTabCleanup(
  ownerId: string,
  ownership: CircleTabOwnership,
) {
  const pending = await withCircleDeadline(CIRCLE_CLEANUP_TIMEOUT_MS, signal =>
    readPendingCircleTabs(ownerId, signal),
  )

  await Promise.allSettled(
    pending.map(async ({ tabId, url }) => {
      await new Promise(resolve => setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS))

      if (await retryCircleTabClose(tabId, url, ownership)) {
        ownership.retire(tabId, url)
        const committed = protectCircleTabRelease(tabId, url)

        if (
          await withCircleDeadline(CIRCLE_CLEANUP_TIMEOUT_MS, signal =>
            recordCircleTabRelease(ownerId, tabId, url, signal),
          )
        ) {
          committed()
        }
      } else {
        ownership.track(tabId, url)
      }
    }),
  )
}

/**
 * Track new action IDs separately from interaction counts and cursor movement.
 * @param run - Mutable source checkpoint for this tab.
 * @returns Page reducer scoped to this scan.
 */
export function createCircleProgressTracker(run: CircleSourceRun) {
  const seen = new Set<string>()
  let idlePageCount = 0
  let consecutiveOlderPageCount = 0

  return (page: CircleCapturePage) => {
    run.pages++
    run.excluded += page.excluded
    const times: number[] = []

    for (const { id, time } of page.posts) {
      if (seen.has(id)) {
        continue
      }

      seen.add(id)
      times.push(time)
      run.earliestMs = Math.min(run.earliestMs ?? time, time)
      run.latestMs = Math.max(run.latestMs ?? time, time)
    }

    run.posts = seen.size
    idlePageCount = times.length || page.advanced ? 0 : idlePageCount + 1
    consecutiveOlderPageCount =
      times.length && Math.max(...times) < run.range.startMs
        ? consecutiveOlderPageCount + 1
        : 0

    if (page.terminal) {
      run.status = 'end'
    } else if (consecutiveOlderPageCount >= 2) {
      run.status = 'boundary'
    } else if (idlePageCount >= 2) {
      run.status = 'idle'
    }
  }
}

/**
 * Poll the top frame, rechecking navigation and account before every write.
 * @param run - Timeline checkpoint or a single missing portrait lookup.
 * @param viewer - Expected account and handle.
 * @param url - Exact temporary tab URL.
 * @param signal - Cancellation shared by all sources.
 * @param activated - Tabs shown during the scan, including between polls.
 * @param binding - The original document of this visit.
 * @returns Reason for leaving the source.
 */
async function scanCircleSource(
  run: CircleSourceRun | { tabId: number; peerId: string; handle: string },
  viewer: Viewer,
  url: string,
  signal: AbortSignal,
  activated: ReadonlySet<number>,
  binding: ReturnType<typeof createDocumentBinding>,
): Promise<CircleSourceRun['status']> {
  const tabId = run.tabId

  if (tabId === undefined) {
    return 'error'
  }

  const controller = new AbortController()
  const cancel = () => controller.abort()
  const takeover = ({ tabId: id }: { tabId: number }) => {
    if (id === tabId) {
      cancel()
    }
  }

  if (signal.aborted) {
    return 'cancelled'
  }

  const detached = () => binding.navigation.aborted || activated.has(tabId)

  if (detached()) {
    return 'detached'
  }

  binding.navigation.addEventListener('abort', cancel, { once: true })
  signal.addEventListener('abort', cancel, { once: true })
  browser.tabs.onActivated?.addListener(takeover)

  try {
    const status = await pollCircleDocument(
      run,
      viewer,
      url,
      controller.signal,
      activated,
      binding,
      tabId,
    )

    return detached() ? 'detached' : status
  } catch (error) {
    if (!controller.signal.aborted) {
      throw error
    }

    return detached() ? 'detached' : 'cancelled'
  } finally {
    binding.navigation.removeEventListener('abort', cancel)
    browser.tabs.onActivated?.removeListener(takeover)
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * @param run - Source or portrait progress.
 * @param viewer - Selected account.
 * @param url - Exact marked route.
 * @param signal - Ends on cancellation, activation or navigation.
 * @param activated - Activation history for this operation.
 * @param binding - Fixed document identity for every authorization attempt.
 * @param tabId - Target of the bounded top-frame requests.
 * @returns Terminal source status.
 */
async function pollCircleDocument(
  run: CircleSourceRun | { tabId: number; peerId: string; handle: string },
  viewer: Viewer,
  url: string,
  signal: AbortSignal,
  activated: ReadonlySet<number>,
  binding: ReturnType<typeof createDocumentBinding>,
  tabId: number,
): Promise<CircleSourceRun['status']> {
  const marker = new URL(url).hash
  // Keep speculative counters private until the page transaction commits.
  const draft = 'source' in run ? { ...run } : undefined
  const accept = draft ? createCircleProgressTracker(draft) : undefined
  let unresponsivePollCount = 0
  let canClaim = true
  const silenceMs = (MAX_CIRCLE_SILENT_POLLS + 1) * CIRCLE_POLL_INTERVAL_MS
  let silenceDeadline = Date.now() + silenceMs
  const lookup = () =>
    withCircleDeadline(
      Math.max(0, silenceDeadline - Date.now()),
      deadline => readCircleTab(tabId, url, deadline, binding),
      signal,
    ).catch(() =>
      signal.aborted ? ('cancelled' as const) : ('timeout' as const),
    )
  // Start discovery before the first polling interval, including for quick stops.
  let documentId = await withCircleDeadline(
    CIRCLE_CLEANUP_TIMEOUT_MS,
    binding,
    signal,
  ).catch(() => undefined)

  // Limit unresponsive pages to about 20 seconds and busy sources to about five minutes.
  for (let tick = 0; tick < MAX_CIRCLE_POLL_ATTEMPTS; tick++) {
    await new Promise(resolve => setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS))

    if (signal.aborted) {
      return 'cancelled'
    }

    if (activated.has(tabId)) {
      return 'detached'
    }

    const tab = await lookup()

    if (typeof tab === 'string') {
      return tab
    }

    // Slow replies and the delays between polls share a single silence deadline.
    const remainingMs = silenceDeadline - Date.now()

    if (++unresponsivePollCount > MAX_CIRCLE_SILENT_POLLS || remainingMs <= 0) {
      return 'timeout'
    }

    if (tab.url === 'about:blank') {
      continue
    }

    if (tab.url && tab.url !== url) {
      return 'detached'
    }

    if (signal.aborted) {
      return 'cancelled'
    }

    if (activated.has(tabId)) {
      return 'detached'
    }

    let response: unknown

    try {
      documentId ??= await withCircleDeadline(remainingMs, binding, signal)

      if (documentId === false) {
        return 'detached'
      }

      if (!documentId) {
        continue
      }

      signal.throwIfAborted()
      // A navigation while the request is outstanding invalidates its reply.
      binding.claim()
      response = await waitForCircleReply(
        browser.tabs.sendMessage(
          tabId,
          {
            type: CIRCLE_MESSAGES.poll,
            marker,
            url,
            ownerId: viewer.viewerId,
            claim: canClaim,
            documentId,
            scroll: 'source' in run && run.pages > 0,
            // Periodically back up to retrigger the page's load sentinel.
            retry: unresponsivePollCount % CIRCLE_SCROLL_RETRY_INTERVAL === 0,
          },
          { frameId: 0 },
        ),
        Math.max(0, silenceDeadline - Date.now()),
        signal,
      )
    } catch {
      return signal.aborted ? 'cancelled' : 'timeout'
    }

    if (signal.aborted) {
      return 'cancelled'
    }

    if (!response) {
      continue
    }

    // Never authorize a replacement document after the first live response.
    canClaim = false
    const parsed = v.safeParse(CircleCaptureSignalSchema, response)

    if (!parsed.success || parsed.output.marker !== marker) {
      return 'invalid'
    }

    const { error, page, profile, viewer: identity } = parsed.output

    if (error) {
      return error
    }

    if (!page && !profile) {
      continue
    }

    if (
      identity?.viewerId !== viewer.viewerId
      || identity.handle.toLowerCase() !== viewer.handle.toLowerCase()
    ) {
      return 'accountChanged'
    }

    const current = await lookup()

    if (typeof current === 'string') {
      return current
    }

    if (activated.has(tabId) || (current.url && current.url !== url)) {
      return 'detached'
    }

    if (signal.aborted) {
      return 'cancelled'
    }

    // Handles can be reassigned. Require both identifiers before storing a portrait.
    if ('peerId' in run) {
      if (
        page
        || profile?.userId !== run.peerId
        || profile.handle?.toLowerCase() !== run.handle.toLowerCase()
      ) {
        return 'invalid'
      }

      await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        deadline => saveCircleAvatar(viewer.viewerId, profile, deadline),
        signal,
      )

      return 'end'
    }

    if (!page || profile || !accept || !draft) {
      return 'invalid'
    }

    const posts = new Map(page.posts.map(post => [post.id, post.time]))
    const incoming = run.source === 'mentions' || run.source === 'notifications'

    if (
      page.posts.some(post => post.time > Date.now() + MAX_CIRCLE_CLOCK_SKEW_MS)
      || page.events.some(
        event =>
          posts.get(event.actionPostId) !== event.occurredAtMs
          || event.peerId === run.ownerId
          || incoming !== (event.direction === 'incoming'),
      )
    ) {
      return 'invalid'
    }

    unresponsivePollCount = 0
    accept(page)
    draft.updatedAtMs = Date.now()
    await withCircleDeadline(
      CIRCLE_OPERATION_TIMEOUT_MS,
      deadline => saveCircle(draft, page, undefined, deadline),
      signal,
    )
    Object.assign(run, draft)
    // Local storage latency must not consume the next page's response window.
    silenceDeadline = Date.now() + silenceMs

    if (run.status !== 'running') {
      return run.status
    }
  }

  return 'limit'
}

/**
 * Serialize sources and preserve all completed transactions on interruption.
 * @param runId - Random scan identifier.
 * @param viewer - Account selected by the extension page.
 * @param range - Requested period, used for early stopping.
 * @param signal - Abort when cancelled or cleared.
 * @param progress - Live checkpoints for the current scan only, bounded by the source count.
 * @param rankings - Shared scheduler for page and portrait requests.
 * @param ownership - Shared evidence for previously opened portraits.
 */
export async function collectCircle(
  runId: string,
  viewer: Viewer,
  range: CircleSourceRun['range'],
  signal: AbortSignal,
  progress: CircleSourceRun[] = [],
  rankings = createCircleQueryScheduler(),
  ownership = createCircleTabOwnership(),
) {
  return withCircleActivations(
    activated =>
      collectSources(
        runId,
        viewer,
        range,
        signal,
        progress,
        rankings,
        activated,
        ownership,
      ),
    ownership,
  )
}

/**
 * @param runId - Unique identifier shared by the scan's temporary tabs.
 * @param viewer - Account selected for collection.
 * @param range - Requested interval.
 * @param signal - Scan cancellation.
 * @param progress - Live source checkpoints.
 * @param rankings - Scheduler for the portrait selection.
 * @param activated - Tabs shown at any point during collection.
 * @param ownership - Track live visits and takeovers of earlier portrait tabs.
 */
async function collectSources(
  runId: string,
  viewer: Viewer,
  range: CircleSourceRun['range'],
  signal: AbortSignal,
  progress: CircleSourceRun[],
  rankings: ReturnType<typeof createCircleQueryScheduler>,
  activated: ReadonlySet<number>,
  ownership: CircleTabOwnership,
) {
  for (const source of CIRCLE_SOURCES) {
    if (signal.aborted) {
      return
    }

    const url = getCircleUrl(source, viewer.handle, runId)
    const run: CircleSourceRun = {
      ownerId: viewer.viewerId,
      ownerHandle: viewer.handle,
      runId,
      range,
      source,
      status: 'running',
      updatedAtMs: Date.now(),
      pages: 0,
      posts: 0,
      excluded: 0,
      url,
    }

    progress.push(run)
    let binding: ReturnType<typeof createDocumentBinding> | undefined

    try {
      await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        deadline => saveCircle(run, undefined, undefined, deadline),
        signal,
      )

      if (!signal.aborted) {
        const visit = await openCircleTab(url, signal, activated, ownership)

        if (!visit) {
          run.status = 'error'

          return
        }

        run.tabId = visit.id
        binding = visit.binding
        // A terminal page may be committed before the worker gets to cleanup.
        run.cleanupPending = run.tabId !== undefined
        await withCircleDeadline(
          CIRCLE_OPERATION_TIMEOUT_MS,
          deadline => saveCircle(run, undefined, undefined, deadline),
          signal,
        )
        run.status = await scanCircleSource(
          run,
          viewer,
          url,
          signal,
          activated,
          binding,
        )
      }
    } catch {
      if (!signal.aborted) {
        logger.warn('Circle source collection failed')
        run.status = 'error'
      }
    } finally {
      run.cleanupPending =
        run.tabId !== undefined
        && run.status !== 'detached'
        && !(await closeCreatedTab(
          run.tabId,
          url,
          binding,
          activated,
          signal.aborted || run.status === 'error',
        ))
        && !ownership.has(run.tabId, url)
      binding?.dispose()

      if (run.cleanupPending && run.tabId !== undefined) {
        ownership.track(run.tabId, url)
      }

      if (signal.aborted) {
        run.status = 'cancelled'
      }

      run.updatedAtMs = Date.now()
      const committed =
        run.tabId !== undefined && !run.cleanupPending
          ? protectCircleTabRelease(run.tabId, url)
          : undefined

      await withCircleDeadline(CIRCLE_OPERATION_TIMEOUT_MS, deadline =>
        saveCircle(run, undefined, committed, deadline),
      )
    }

    if (
      !['end', 'boundary', 'idle', 'timeout', 'invalid', 'limit'].includes(
        run.status,
      )
    ) {
      return
    }
  }

  // Mention entities often carry only a handle. Bound extra X visits per scan.
  if (signal.aborted) {
    return
  }

  const subscriber = `portraits:${runId}`
  const cancel = () => rankings.cancel(subscriber)

  signal.addEventListener('abort', cancel, { once: true })
  const result = await rankings
    .request({ ownerId: viewer.viewerId, range }, subscriber, -1)
    .finally(() => signal.removeEventListener('abort', cancel))

  if (!result || signal.aborted) {
    return
  }

  const { ranking } = result
  const pendingPeerIds = new Set<string>()

  // Only the cancellable portrait operations can end normally on user abort.
  // Final checkpoint writes below use independent deadlines and must still report failures.
  function ignoreCancellation(error: unknown) {
    if (
      !signal.aborted
      || !(error instanceof Error)
      || error.name !== 'AbortError'
    ) {
      throw error
    }
  }

  // Retry each older tab once without blocking unrelated portrait lookups.
  const previous = await withCircleDeadline(
    CIRCLE_OPERATION_TIMEOUT_MS,
    deadline => readAvatarTabs(viewer.viewerId, deadline),
    signal,
  ).catch(ignoreCancellation)

  if (!previous) {
    return
  }

  for (const { tabId, url, peerId } of previous) {
    if (signal.aborted) {
      return
    }

    if (
      ownership.has(tabId, url)
      || (await closeCircleTab(tabId, url, undefined, ownership))
    ) {
      ownership.retire(tabId, url)
      const committed = protectCircleTabRelease(tabId, url)

      await withCircleDeadline(CIRCLE_OPERATION_TIMEOUT_MS, deadline =>
        removeAvatarTab(viewer.viewerId, tabId, url, committed, deadline),
      )
    } else {
      ownership.track(tabId, url)

      if (peerId) {
        pendingPeerIds.add(peerId)
      }
    }
  }

  // Exclude outstanding lookups before counting the five visits available to this scan.
  const missing = ranking.filter(
    ({ peerId, profile }) =>
      profile?.handle && !profile.avatarUrl && !pendingPeerIds.has(peerId),
  )

  for (const { peerId, profile } of missing.slice(
    0,
    MAX_CIRCLE_PROFILE_VISITS,
  )) {
    if (signal.aborted || !profile?.handle) {
      return
    }

    const handle = profile.handle
    const url = getCircleUrl('profile', handle, runId)
    const visit = await openCircleTab(url, signal, activated, ownership).catch(
      ignoreCancellation,
    )

    if (!visit) {
      return
    }

    const { id, binding } = visit

    let status: CircleSourceRun['status'] = 'error'
    let released: boolean

    try {
      await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        deadline =>
          saveAvatarTab(viewer.viewerId, { tabId: id, url, peerId }, deadline),
        signal,
      )
      status = await scanCircleSource(
        { tabId: id, peerId, handle },
        viewer,
        url,
        signal,
        activated,
        binding,
      )
    } catch (error) {
      ignoreCancellation(error)
    } finally {
      released =
        status === 'detached'
        || (await closeCreatedTab(
          id,
          url,
          binding,
          activated,
          signal.aborted || status === 'error',
        ))
        || ownership.has(id, url)
      binding.dispose()

      // The add may have committed before cancellation delivered its result.
      // Delete by the full visit key even when its completion was never observed.
      if (released) {
        const committed = protectCircleTabRelease(id, url)

        await withCircleDeadline(CIRCLE_OPERATION_TIMEOUT_MS, deadline =>
          removeAvatarTab(viewer.viewerId, id, url, committed, deadline),
        )
      } else {
        ownership.track(id, url)
      }
    }

    // Limit each scan to one newly stranded tab if the browser cannot close it.
    if (!released || (status !== 'end' && status !== 'invalid')) {
      return
    }
  }
}
