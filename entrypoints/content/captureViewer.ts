import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import {
  findGraphqlViewer,
  findResponseViewer,
  findViewer,
} from '~/features/browsing-history/utils/viewer'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import type { Viewer } from '~/schemas/shared/viewer'

/**
 * Track the document's public viewer and reject responses predating an account switch.
 * @param shouldPublish - Publish the initial identity for a dedicated collection tab.
 * @returns Identity readers and handlers scoped to the current document.
 */
export function createCaptureViewer(shouldPublish: boolean) {
  let initialViewer: Viewer | undefined
  let responseViewer: Viewer | undefined
  let viewerSequence = 0
  let switchedAt = 0
  let shouldPublishViewer = shouldPublish

  /**
   * Replays the latest account response when capture ran before the isolated
   * listener, or reads the initial state if X has not fetched a viewer.
   */
  function publishViewer() {
    const state: unknown = Reflect.get(window, '__INITIAL_STATE__')
    const viewer =
      responseViewer ?? (state == null ? initialViewer : findViewer(state))

    if (viewer) {
      window.postMessage(
        {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: CAPTURE_MESSAGES.viewer,
          viewer,
        },
        location.origin,
      )
    }
  }

  // X can discard the initial directory before the isolated UI mounts.
  // Keep only the public identity and stop observing as soon as it is available.
  if (document.readyState === 'loading') {
    const observer = new MutationObserver(() => {
      initialViewer ??= findViewer(Reflect.get(window, '__INITIAL_STATE__'))

      if (initialViewer || responseViewer) {
        observer.disconnect()

        if (shouldPublishViewer && !responseViewer) {
          publishViewer()
        }
      }
    })

    observer.observe(document, { childList: true, subtree: true })
    document.addEventListener('DOMContentLoaded', () => observer.disconnect(), {
      once: true,
    })
  }

  /**
   * Consume identity responses even when a newer request already won.
   * @param path - Validated API pathname.
   * @param payload - Parsed response body.
   * @param sequence - Request order shared by fetch and XHR.
   * @returns Whether this response carries an account identity.
   */
  function acceptViewer(path: string, payload: unknown, sequence: number) {
    const viewer = findResponseViewer(path, payload)

    if (viewer) {
      if (sequence < viewerSequence) {
        return true
      }

      viewerSequence = sequence
      const previous = (responseViewer ?? initialViewer)?.viewerId

      if (previous && previous !== viewer.viewerId) {
        switchedAt = sequence
      }

      responseViewer = viewer

      if (shouldPublishViewer) {
        publishViewer()
      }

      return true
    }

    return false
  }

  return {
    acceptViewer,
    get switchedAt() {
      return switchedAt
    },
    get viewerId() {
      return (responseViewer ?? initialViewer)?.viewerId
    },
    resolveViewer() {
      return (
        responseViewer
        ?? initialViewer
        ?? findViewer(Reflect.get(window, '__INITIAL_STATE__'))
      )
    },
    observeProfile(payload: unknown) {
      initialViewer ??= findGraphqlViewer(payload)
    },
    requestViewer() {
      shouldPublishViewer = true
      publishViewer()
    },
  }
}
