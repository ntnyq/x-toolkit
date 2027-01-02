import { raceWithSignal } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import { isRecord } from '~/utils/isRecord'
import { logger } from '~/utils/logger'
import { readPendingCircleTabs, recordCircleTabRelease } from './repository'
import { findCircleSource } from './route'
import { watchCircleNavigation } from './tabNavigation'
import {
  circleWorkerId,
  createCircleVisit,
  hasCircleAddressChanged,
  hasRecoveredTabChanged,
  watchCircleTabChanges,
  withCircleActivations,
} from './tabOwnership'
import {
  beginCircleTabLookup,
  hasCircleTabRelease,
  isCircleTabReleased,
  protectCircleTabRelease,
  releaseCircleVisit,
} from './tabRelease'
import { withCircleDeadline } from './transactions'
import type { CircleTabOwnership } from '../types'
import type { CircleTabSnapshot } from './tabOwnership'

/**
 * Bound individual scan operations without charging local storage time to the page.
 */
export const CIRCLE_OPERATION_TIMEOUT_MS = 10000

/**
 * Limit tab creation and release late arrivals only after a fresh ownership check.
 * @param url - Unique route for the new tab.
 * @param signal - Active scan cancellation.
 * @param activated - Tabs shown while creation was pending.
 * @param ownership - Coordinate initial navigation with overlapping cleanup.
 * @returns The tab and its document binding, including navigation during creation.
 */
export async function openCircleTab(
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

    if (id !== undefined && activated.has(id)) {
      visit.state.revoke()
    }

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
        !(await retryCircleTabRelease(
          id,
          url,
          ownership,
          createDocumentBinding(id, url, visit),
        ))
      ) {
        logger.warn('Late circle tab could not be verified or released')
      }
    }, ownership)
      .catch(() => undefined)
      .finally(visit.dispose)

    throw error
  }
}

/**
 * Shared deadline for tab reads, ownership verification and release, in milliseconds.
 */
export const CIRCLE_CLEANUP_TIMEOUT_MS = 1000
/**
 * A release may still be pending after the deadline. Suppress duplicates until it settles.
 */
const releasingTabIds = new Set<number>()

/**
 * Delay between top-frame polls in milliseconds.
 */
export const CIRCLE_POLL_INTERVAL_MS = 650
/**
 * A failed lookup alone does not establish that the user closed a tab.
 * @param tabId - Browser-assigned tab ID.
 * @param url - Expected target of any pending navigation.
 * @param signal - Prevent fallback queries after cancellation or timeout.
 * @param binding - Track completion even when only a fallback snapshot is available.
 * @param retire - Stop observing the exact visit on a late refusal.
 * @returns An inactive tab, a confirmed loss of ownership, or a retryable lookup error.
 */
export async function readCircleTab(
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
      || (current.id !== undefined && current.id !== tabId)
      || current.active
      || current.incognito
      || hasCircleAddressChanged(
        current,
        url,
        !!binding || current.status === 'loading' || !!current.pendingUrl,
      )
    ) {
      // A successful full query also proves absence. Its late result can
      // surrender the original visit, but can never authorize release.
      if (signal.aborted) {
        if (current) {
          binding?.observe(current)
        }

        releaseCircleVisit(tabId, url)
        retire?.(tabId, url)
      }

      return 'detached'
    }

    // Only a direct, timely lookup can authorize a release or a write.
    if (!signal.aborted) {
      binding?.observe(current)
    }

    return tab?.active === false ? tab : 'error'
  } finally {
    lookup.finish()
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
        && visit.state.identify(response)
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
    state: visit.state,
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
interface CircleReleaseOptions {
  /**
   * Offer a verified document only to its current scan after explicit release.
   */
  onReleased?: (
    tabId: number,
    url: string,
    documentId: string,
    snapshot: CircleTabSnapshot,
  ) => void
  /**
   * Only the live creator may finish binding an early cancellation.
   */
  binding?: ReturnType<typeof createDocumentBinding>
  /**
   * Reuse a recovered visit through retries and tab removal events.
   */
  acquire?: CircleTabOwnership['acquire']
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
export async function releaseCircleTab(
  tabId: number,
  url: string,
  startupSignal?: AbortSignal,
  options: CircleReleaseOptions = {},
) {
  const { binding, retire = binding?.retire } = options

  if (binding?.navigation.aborted) {
    return true
  }

  if (startupSignal?.aborted) {
    return false
  }

  let marker: string

  try {
    marker = new URL(url).hash
  } catch {
    return true
  }

  // A checkpoint without a valid scan marker cannot establish ownership.
  if (!url.startsWith('https://x.com/') || !findCircleSource(marker)) {
    return true
  }

  const state =
    binding?.state ?? options.acquire?.(tabId, url) ?? createCircleVisit()

  // Register the queued visit before deferring it behind an older release.
  // A replacement during the wait must invalidate this checkpoint too.
  if (releasingTabIds.has(tabId)) {
    return state.signal.aborted
  }

  state.bind()
  const attempt = state.verify()

  if (!attempt) {
    return state.signal.aborted
  }

  const controller = new AbortController()
  const { signal } = controller
  const deadline = performance.now() + CIRCLE_CLEANUP_TIMEOUT_MS
  const abort = () => controller.abort()
  const timer = setTimeout(abort, CIRCLE_CLEANUP_TIMEOUT_MS)
  // Keep this generation through both replies and the final browser read.
  const visit = beginCircleTabLookup(tabId, url)
  let confirming = false
  let dispatched = false

  function surrender() {
    // Revoke synchronously even if recording the refusal fails. A failed
    // checkpoint deletion must not reauthorize this visit on a later retry.
    state.revoke()

    if (visit.isCurrent() && !hasCircleTabRelease(tabId, url)) {
      releaseCircleVisit(tabId, url)
    }
  }

  const invalidate = (id: number) => {
    if (id === tabId) {
      surrender()
    }
  }
  const onActivated = (info: { tabId: number }) => invalidate(info.tabId)
  const stopChanges = watchCircleTabChanges(invalidate)

  // Chrome 111–115 need explicit cancellation forwarding instead of AbortSignal.any().
  startupSignal?.addEventListener('abort', abort, { once: true })
  browser.tabs.onActivated?.addListener(onActivated)

  // A durable release wins even if the receiver or the other replica stalls.
  let checked = false
  const onUpdated = (
    id: number,
    change: {
      url?: string
      status?: string
      pinned?: boolean
      discarded?: boolean
    },
    tab?: CircleTabSnapshot,
  ) => {
    if (id !== tabId) {
      return
    }

    if (
      hasRecoveredTabChanged(change, tab)
      || (tab
        && (!state.matchesRelease(tab) || hasCircleAddressChanged(tab, url)))
      || (confirming && (tab?.pendingUrl || tab?.status === 'loading'))
    ) {
      if (confirming) {
        surrender()
      } else {
        state.revoke()
      }
    }
  }

  // The live binding tracks the initial navigation. Once claimed, apply
  // the same strict event checks as for a recovered document.
  state.signal.addEventListener('abort', abort, { once: true })

  if (!binding) {
    browser.tabs.onUpdated?.addListener(onUpdated)
  }

  const backup = isCircleTabReleased(tabId, url, !binding).then(result => {
    checked = true

    if (result === true) {
      state.revoke()
    }

    return result
  })
  const hasRelease = async () => {
    if (!checked && !signal.aborted) {
      await raceWithSignal(backup, signal).catch(() => undefined)
    }

    return state.signal.aborted || !visit.isCurrent()
  }

  // Keep the original generation until the browser replies. A late identity
  // can only constrain subsequent probes, never authorize a release.
  async function verifyDocument(
    phase: 'verify' | 'confirm',
    documentId?: string,
  ) {
    const lookup = beginCircleTabLookup(tabId, url)

    try {
      const response: unknown = await browser.tabs.sendMessage(
        tabId,
        {
          type: CIRCLE_MESSAGES.poll,
          marker,
          url,
          verify: true,
          workerId: circleWorkerId,
          documentId,
          claim: phase === 'verify' && !!binding,
          confirm: phase === 'confirm',
        },
        { frameId: 0 },
      )

      if (!lookup.isCurrent() || response == null) {
        return
      }

      // A legacy receiver can echo a valid UUID without checking the worker.
      let reply: unknown = response

      if (phase === 'confirm') {
        reply =
          isRecord(response) && response['workerId'] === circleWorkerId
            ? response['documentId']
            : undefined
      }

      const isLate = signal.aborted

      if (
        typeof reply !== 'string'
        || !v.is(v.pipe(v.string(), v.uuid()), reply)
        || !state.identify(reply)
      ) {
        state.revoke()

        if (isLate) {
          releaseCircleVisit(tabId, url)
          retire?.(tabId, url)
        }

        return
      }

      return reply
    } finally {
      lookup.finish()
    }
  }

  try {
    let documentId: string | undefined
    let previous: CircleTabSnapshot | undefined

    for (const phase of ['verify', 'confirm'] as const) {
      const tab = await raceWithSignal(
        readCircleTab(tabId, url, signal, binding, retire),
        signal,
      )

      if (typeof tab === 'string') {
        if (tab === 'detached') {
          state.revoke()
        }

        return state.signal.aborted || (await hasRelease())
      }

      if (!state.matchesRelease(tab)) {
        surrender()

        return true
      }

      // During navigation the outgoing document can still answer both probes.
      // Only the creator has continuous evidence of the original page load.
      if (!binding && tab.status === 'loading') {
        if (previous?.status === 'complete') {
          state.revoke()

          return true
        }

        return await hasRelease()
      }

      previous = tab

      if (
        tab.pendingUrl
        || (tab.url === 'about:blank' && (binding || tab.status === 'loading'))
      ) {
        return await hasRelease()
      }

      if (phase === 'verify' && binding) {
        const initial = await binding(signal)

        if (!initial) {
          if (initial === false) {
            state.revoke()
          }

          return state.signal.aborted || (await hasRelease())
        }

        documentId = initial
      }

      // The second reply must come from the same isolated document after
      // all storage checks. It cannot attest to the browser's current tab.
      if (phase === 'confirm') {
        confirming = true

        if (binding) {
          browser.tabs.onUpdated?.addListener(onUpdated)
        }
      }

      const reply = await raceWithSignal(
        verifyDocument(phase, documentId),
        signal,
      )

      if (reply == null) {
        return await hasRelease()
      }

      documentId = reply
      binding?.claim()

      if (phase === 'verify') {
        const result = await raceWithSignal(backup, signal)

        attempt.authorize(reply, result)

        if (result !== false) {
          return result === true
        }
      }
    }

    if (!visit.isCurrent() || hasCircleTabRelease(tabId, url)) {
      state.revoke()

      return true
    }

    if (signal.aborted || releasingTabIds.has(tabId)) {
      return state.signal.aborted
    }

    // The browser can switch or navigate the tab before delivering the
    // document reply. Never fall back to a query or retry an ambiguous ID.
    let current: CircleTabSnapshot

    try {
      current = await raceWithSignal(browser.tabs.get(tabId), signal)
    } catch {
      surrender()

      return true
    }

    if (
      !current
      || !previous
      || current.active !== false
      || current.incognito
      || current.highlighted
      || current.pinned
      || current.discarded
      || current.pendingUrl
      || (current.status !== undefined && current.status !== 'complete')
      || (previous.status === 'complete' && current.status !== 'complete')
      || (current.id !== undefined && current.id !== tabId)
      || current.id !== previous.id
      || current.windowId !== previous.windowId
      || current.lastAccessed !== previous.lastAccessed
      || current.url !== previous.url
      || hasCircleAddressChanged(current, url)
      // Timer callbacks can run after an already queued browser response.
      || performance.now() >= deadline
      || !visit.isCurrent()
      || hasCircleTabRelease(tabId, url)
    ) {
      surrender()

      return true
    }

    if (signal.aborted || releasingTabIds.has(tabId)) {
      return false
    }

    if (!documentId || !attempt.confirm(documentId, current)) {
      return state.signal.aborted
    }

    // tabs.remove cannot be cancelled if activation wins after dispatch.
    // Only stop the verified document's collector, leaving the tab intact.
    const release = async () => {
      dispatched = true
      releasingTabIds.add(tabId)

      try {
        const accepted: unknown = await browser.tabs.sendMessage(
          tabId,
          {
            type: CIRCLE_MESSAGES.release,
            marker,
            url,
            workerId: circleWorkerId,
            documentId,
          },
          { frameId: 0 },
        )
        // A stale receiver's refusal also ends this visit.
        const reusable =
          accepted === true
          && !signal.aborted
          && (!current.url || current.url === url)
          && current.status === 'complete'
          && visit.isCurrent()
          && !hasCircleTabRelease(tabId, url)

        attempt.settle(true)

        if (reusable && documentId) {
          options.onReleased?.(tabId, url, documentId, current)
        }
      } catch (error) {
        attempt.settle(false)

        throw error
      } finally {
        releasingTabIds.delete(tabId)
      }
    }

    await raceWithSignal(release(), signal)

    return true
  } catch {
    // A timed-out release can still succeed or reject after listeners stop.
    // Retire the checkpoint before another scheduler can retry the same ID.
    if (
      dispatched
      && !state.signal.aborted
      && (signal.aborted || performance.now() >= deadline)
    ) {
      surrender()
    }

    return await hasRelease()
  } finally {
    visit.finish()

    attempt.cancel()
    state.signal.removeEventListener('abort', abort)

    if (!binding || confirming) {
      browser.tabs.onUpdated?.removeListener(onUpdated)
    }

    browser.tabs.onActivated?.removeListener(onActivated)
    stopChanges()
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
 * @returns True after release or a definite loss of ownership.
 */
export async function retryCircleTabRelease(
  tabId: number,
  url: string,
  ownership: CircleTabOwnership,
  binding?: ReturnType<typeof createDocumentBinding>,
) {
  // Cancelled visits can still be on the initial blank page. Give them
  // three poll intervals, and retry a recovered checkpoint once.
  const attempts = binding ? 4 : 2
  const visit = beginCircleTabLookup(tabId, url)

  try {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt) {
        await new Promise(resolve =>
          setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS),
        )
      }

      if (
        !visit.isCurrent()
        || ownership.has(tabId, url)
        || (await releaseCircleTab(tabId, url, undefined, {
          binding,
          acquire: ownership.acquire,
          retire: ownership.retire,
        }))
      ) {
        return true
      }
    }

    return false
  } finally {
    visit.finish()
  }
}

/**
 * @param tabId - ID returned by tabs.create.
 * @param url - Expected route of this visit.
 * @param binding - Identity of the initial document.
 * @param ownership - Visit registry retained throughout the scan.
 * @param retry - Retain the binding after cancellation or a failed checkpoint.
 * @param onReleased - Keep a single candidate for the next serial visit.
 * @returns Whether cleanup has finished for this visit.
 */
export async function releaseCreatedTab(
  tabId: number,
  url: string,
  binding: ReturnType<typeof createDocumentBinding> | undefined,
  ownership: CircleTabOwnership,
  retry: boolean,
  onReleased?: CircleReleaseOptions['onReleased'],
) {
  if (!binding || binding.navigation.aborted) {
    return true
  }

  return retry
    ? retryCircleTabRelease(tabId, url, ownership, binding)
    : releaseCircleTab(tabId, url, undefined, { binding, onReleased })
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

      if (await retryCircleTabRelease(tabId, url, ownership)) {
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
 * Keep at most one released document between serial visits. No recovery
 * operation or subsequent scan can obtain its navigation permission.
 * @param signal - Cancellation shared by all visits in this scan.
 * @param activated - Tabs shown to the user since collection started.
 * @param ownership - Registry watching activation, replacement and removal.
 * @returns Scan-scoped tab creation, handoff and listener cleanup.
 */
export function createCircleTabSession(
  signal: AbortSignal,
  activated: ReadonlySet<number>,
  ownership: CircleTabOwnership,
) {
  let candidate:
    | {
        id: number
        url: string
        documentId: string
        snapshot: CircleTabSnapshot
        guard: ReturnType<typeof watchCircleNavigation>
      }
    | undefined

  function dispose() {
    candidate?.guard.dispose()
    candidate = undefined
  }

  const remember: NonNullable<CircleReleaseOptions['onReleased']> = (
    id,
    url,
    documentId,
    snapshot,
  ) => {
    dispose()

    if (signal.aborted || activated.has(id)) {
      return
    }

    const guard = watchCircleNavigation(url, ownership)

    guard.bind(id)
    guard.claim()
    candidate = { id, url, documentId, snapshot, guard }
  }

  async function reuse(
    previous: NonNullable<typeof candidate>,
    nextUrl: string,
    deadline: AbortSignal,
  ) {
    const { id, url, documentId, snapshot, guard } = previous

    if (guard.state.signal.aborted || activated.has(id)) {
      return
    }

    const tab = await browser.tabs.get(id)

    if (
      deadline.aborted
      || guard.state.signal.aborted
      || activated.has(id)
      || tab.id !== id
      || tab.active !== false
      || tab.incognito
      || tab.pinned
      || tab.highlighted
      || tab.discarded
      || tab.pendingUrl
      || tab.status !== 'complete'
      || tab.url !== snapshot.url
      || tab.windowId !== snapshot.windowId
      || tab.lastAccessed !== snapshot.lastAccessed
    ) {
      return
    }

    // Register before dispatch. An early navigation event belongs to the
    // destination, while the old document checks visibility at location.replace.
    guard.dispose()
    const visit = watchCircleNavigation(nextUrl, ownership, url)
    const binding = createDocumentBinding(id, nextUrl, visit)
    let arrived = false
    const stop = () => binding.dispose()

    deadline.addEventListener('abort', stop, { once: true })

    try {
      const accepted: unknown = await browser.tabs.sendMessage(
        id,
        {
          type: CIRCLE_MESSAGES.navigate,
          marker: new URL(url).hash,
          url,
          nextUrl,
          documentId,
          workerId: circleWorkerId,
        },
        { frameId: 0 },
      )

      if (accepted !== true) {
        return
      }

      // The old receiver can still answer until the browser commits the new URL.
      while (!deadline.aborted && !binding.navigation.aborted) {
        const current = await browser.tabs.get(id)

        binding.observe(current)

        if (deadline.aborted || binding.navigation.aborted) {
          return
        }

        if (
          (current.url === nextUrl || (!current.url && visit.hasStarted(id)))
          && !current.pendingUrl
        ) {
          arrived = true

          return {
            id,
            binding,
          }
        }

        await new Promise(resolve =>
          setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS),
        )
      }
    } finally {
      deadline.removeEventListener('abort', stop)

      if (!arrived) {
        binding.dispose()
      }
    }
  }

  async function open(url: string) {
    const previous = candidate

    candidate = undefined

    if (previous) {
      const visit = await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        deadline => reuse(previous, url, deadline),
        signal,
      )
        .catch(() => undefined)
        .finally(previous.guard.dispose)

      if (visit) {
        return visit
      }
    }

    signal.throwIfAborted()

    return openCircleTab(url, signal, activated, ownership)
  }

  return {
    open,
    remember,
    dispose,
    wasActivated: (id: number) => activated.has(id),
  }
}
