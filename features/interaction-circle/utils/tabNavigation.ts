import { browser } from '#imports'
import { createCircleVisit, hasCircleAddressChanged } from './tabOwnership'
import { releaseCircleVisit } from './tabRelease'
import type { CircleTabOwnership } from '../types'
import type { CircleTabSnapshot } from './tabOwnership'

/**
 * URL and loading updates can arrive independently before tabs.create resolves.
 * @returns Evidence for one possible initial navigation, discarded after binding another ID.
 */
function createNavigationHistory() {
  return {
    hasStarted: false,
    hasArrived: false,
    isComplete: false,
    hasTarget: false,
    isBlank: false,
    // An addressless completion can belong to the browser placeholder.
    hasHiddenCompletion: false,
    isLoadingWithoutAddress: false,
    isReplaced: false,
  }
}

/**
 * Distinguish the first target load from a second navigation, even before
 * tabs.create returns the ID. Only record updates that affect ownership.
 * @param url - Exact destination including the visit marker.
 * @param ownership - Registry shared with concurrently running cleanup.
 * @param previousUrl - Released document visible until a replacement commits.
 * @returns Navigation history scoped to the visit and a listener disposer.
 */
export function watchCircleNavigation(
  url: string,
  ownership: CircleTabOwnership,
  previousUrl?: string,
) {
  const candidates = new Map<
    number,
    ReturnType<typeof createNavigationHistory>
  >()
  const state = createCircleVisit()

  function historyFor(id: number) {
    const existing = candidates.get(id)

    if (existing) {
      return existing
    }

    const history = createNavigationHistory()

    candidates.set(id, history)

    return history
  }

  let target: number | undefined
  let identified = false
  let claimed = false

  // A scan can be suspended before its final checkpoint. Protect the exact
  // document as soon as the browser invalidates the live claim.
  function protectLiveVisit() {
    if (target !== undefined && state.isRevoked) {
      releaseCircleVisit(target, url)
    }
  }

  function detach(id: number) {
    historyFor(id).isReplaced = true

    if (target === id) {
      state.revoke()
    }
  }

  // A snapshot describes the current document, not another loading event.
  function observe(tab: CircleTabSnapshot, id = target ?? tab.id) {
    if (id === undefined || (target !== undefined && id !== target)) {
      return
    }

    const history = historyFor(id)

    const isPreviousDocument =
      previousUrl
      && tab.url === previousUrl
      && !history.hasTarget
      && !history.hasArrived

    if (
      tab.active
      || tab.incognito
      || (history.isComplete && tab.status === 'loading')
      || tab.pinned
      || tab.highlighted
      || tab.discarded
      || (isPreviousDocument
        ? !!tab.pendingUrl && tab.pendingUrl !== url
        : hasCircleAddressChanged(tab, url, true))
    ) {
      detach(id)

      return
    }

    if (tab.url === 'about:blank') {
      if (
        history.hasTarget
        || history.hasArrived
        || history.isComplete
        || identified
      ) {
        detach(id)
      }

      return
    }

    // Chrome may expose the receiver between two loading reports for one
    // document. Defer the first probe until the hidden load settles, so a
    // later report cannot invalidate an already identified document.
    if (!tab.url && !identified && !claimed) {
      if (tab.status === 'loading') {
        history.isLoadingWithoutAddress = true
      } else if (tab.status === 'complete') {
        history.isLoadingWithoutAddress = false

        // A direct lookup may see completion before the update event.
        if (history.hasStarted && !history.hasHiddenCompletion) {
          history.isComplete = true
        }
      }
    }

    if (tab.url === url) {
      if (history.hasStarted) {
        history.hasHiddenCompletion = false
      }

      history.hasTarget = true

      if (tab.status === 'complete') {
        history.isComplete = true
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

    const history = historyFor(id)

    if (
      history.hasHiddenCompletion
      && (change.url !== undefined || change.status === 'loading')
    ) {
      if (change.url === url || tab?.url === url) {
        history.hasHiddenCompletion = false
      }

      // Let the normal initial-load tracker combine complementary events.
      // It rejects repeated loading or address updates, including reloads.
      if (
        history.hasTarget
        // An earlier identity probe can finish between loading and its
        // complementary URL. A claim or another load still ends this window.
        || (identified
          && (!history.hasStarted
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
      && !history.isBlank
      && !history.hasStarted
      && !history.hasTarget
      && !history.hasArrived
      && !history.isComplete
    ) {
      observe(tab, id)
      history.hasHiddenCompletion = true

      return
    }

    // A second unidentified completion cannot establish that the first
    // document was a placeholder. Do not claim the replacement.
    if (
      change.status === 'complete'
      && history.hasHiddenCompletion
      && history.hasStarted
      && tab?.url !== url
      && !history.hasTarget
    ) {
      detach(id)

      return
    }

    // Chrome can repeat a URL-less loading status while starting one hidden
    // document. Only its first receiver can establish the marked identity.
    if (
      change.status === 'loading'
      && change.url === undefined
      && tab?.status === 'loading'
      && !tab.url
      && !tab.pendingUrl
      && history.hasStarted
      && !history.hasTarget
      && !history.hasArrived
      && !history.hasHiddenCompletion
      && !history.isComplete
      && !identified
      && !claimed
    ) {
      observe(tab, id)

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
    const history = historyFor(id)
    const isStarting = change.status === 'loading'
    const address = change.url

    if (
      address === 'about:blank'
      && !identified
      && !history.hasTarget
      && !history.hasArrived
      && !history.isComplete
    ) {
      // A status-only loading event may precede the placeholder URL.
      history.hasStarted = false

      if (change.status === 'complete') {
        history.isBlank = false
      } else {
        history.isBlank = true
      }

      return
    }

    // A blank placeholder can finish in a separate status-only event.
    if (history.isBlank && address === undefined && !identified) {
      if (change.status === 'complete') {
        history.isBlank = false
      }

      return
    }

    history.isBlank = false

    if (
      (history.hasTarget && isStarting && address === url)
      || (claimed && (isStarting || address !== undefined))
      || (identified
        && !history.hasStarted
        && !history.hasArrived
        && (isStarting || address !== undefined))
      || (address !== undefined
        && (address !== url || history.hasArrived || history.isComplete))
      || (isStarting && (history.hasStarted || history.isComplete))
    ) {
      detach(id)

      return
    }

    if (isStarting) {
      history.hasStarted = true
    }

    if (address !== undefined) {
      history.hasArrived = true
    }

    if (change.status === 'complete') {
      history.isComplete = true
    }
  }

  browser.tabs.onUpdated?.addListener(update)

  return {
    state,
    retire: ownership.retire,
    bind(id: number) {
      const history = historyFor(id)

      // Once creation resolves, discard observations for unrelated tabs.
      candidates.clear()
      candidates.set(id, history)
      target = id
      ownership.beginVisit(id, state)

      if (history.isReplaced) {
        state.revoke()
      }

      return state.signal
    },
    // Chrome can hide both URLs without the tabs permission. Wait for a
    // fresh load before probing the new receiver with its exact marked URL.
    hasStarted(id: number) {
      return historyFor(id).hasStarted
    },
    awaitingAddress(id: number) {
      const history = historyFor(id)

      return (
        !history.hasTarget
        && ((history.hasHiddenCompletion && history.hasStarted)
          || (history.isLoadingWithoutAddress
            && !history.hasArrived
            && !history.isComplete))
      )
    },
    // Identification may precede the complementary URL or loading update.
    // A completed snapshot, like a complete event, ends the initial load.
    identified() {
      identified = true
      state.signal.addEventListener('abort', protectLiveVisit, { once: true })
    },
    // Once polling starts or ownership verification succeeds, even an
    // otherwise complementary update must not extend the existing claim.
    claim() {
      claimed = true
    },
    observe,
    dispose() {
      state.signal.removeEventListener('abort', protectLiveVisit)

      if (target !== undefined) {
        ownership.endVisit(target, state)
      }

      browser.tabs.onUpdated?.removeListener(update)
    },
  }
}
