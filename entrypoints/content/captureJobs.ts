import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { BOOKMARK_FRAGMENT } from '~/features/bookmarks/constants'
import { parseBookmarkPage } from '~/features/bookmarks/utils/capture'
import { isBookmarkPath } from '~/features/bookmarks/utils/routes'
import {
  matchesOperation,
  parseCirclePage,
  parseCircleProfile,
} from '~/features/interaction-circle/utils/capture'
import {
  UNFOLLOW_RESULTS,
  UNFOLLOW_SIGNALS,
} from '~/features/relationships/constants/following'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import {
  SYNC_FRAGMENT,
  UNFOLLOW_FRAGMENT,
} from '~/features/relationships/constants/sync'
import { observeContinuation } from '~/features/relationships/utils/continuation'
import {
  parseFollowingPage,
  readFollowingTotal,
} from '~/features/relationships/utils/following'
import { getUnfollowEvidence } from '~/features/relationships/utils/unfollow'
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { observeEmbeddedPosts } from './embeddedPosts'
import type { findCircleSource } from '~/features/interaction-circle/utils/route'
import type { createCaptureViewer } from './captureViewer'

/**
 * Bind temporary collection jobs to the original document and account sequence.
 * @param viewer - Live account tracker for this document.
 * @param circle - Operation selected by the initial document fragment.
 * @returns Response and failure handlers shared by fetch and XHR.
 */
export function createCaptureJobs(
  viewer: ReturnType<typeof createCaptureViewer>,
  circle: ReturnType<typeof findCircleSource>,
) {
  const href = location.href
  const resumeFollowing = observeContinuation()
  const observeUnfollowRequests = location.hash?.startsWith(UNFOLLOW_FRAGMENT)
  const marker = location.hash
  const circleCursors = circle ? new Set<string>() : undefined
  // Only this dedicated navigation can publish native bookmark responses.
  const bookmarkSource =
    location.hash?.startsWith(BOOKMARK_FRAGMENT)
    && isBookmarkPath(location.pathname)

  // The first page can arrive in the document stream without a fetch.
  // Share cursor tracking with later responses and consume one matching page.
  if (circle) {
    const controller = new AbortController()

    observeEmbeddedPosts({
      signal: controller.signal,
      onProfile(payload) {
        if (
          controller.signal.aborted
          || location.href !== href
          || viewer.switchedAt
        ) {
          return
        }

        viewer.observeProfile(payload)
        const identity = viewer.resolveViewer()

        if (!identity) {
          return
        }

        const profile =
          circle === 'profile' ? parseCircleProfile(payload) : undefined
        const page =
          circle === 'profile'
            ? undefined
            : parseCirclePage(payload, identity.viewerId, circle, circleCursors)

        if (page || profile) {
          controller.abort()
          window.postMessage(
            page
              ? { marker, viewer: identity, page }
              : { marker, viewer: identity, profile },
            location.origin,
          )
        }
      },
    })
  }

  /**
   * Only circle responses are exclusive. Other sources also feed ordinary media capture.
   * @param url - Validated response URL.
   * @param path - Response pathname.
   * @param payload - Decoded response.
   * @param sequence - Request order within this document.
   * @param at - Start time in milliseconds.
   * @param viewerId - Public account ID at request time.
   * @returns Whether the response belongs exclusively to the active circle.
   */
  function publishJobResponse(
    url: string,
    path: string,
    payload: unknown,
    sequence: number,
    at: number,
    viewerId?: string,
  ) {
    if (circle && location.href === href && matchesOperation(path, circle)) {
      const identity = viewer.resolveViewer()
      const hasViewerChanged =
        sequence < viewer.switchedAt
        || (viewerId && viewerId !== identity?.viewerId)

      if (circle === 'profile') {
        const profile =
          identity && !hasViewerChanged
            ? parseCircleProfile(payload)
            : undefined

        window.postMessage(
          profile
            ? { marker, viewer: identity, profile }
            : {
                marker,
                error: hasViewerChanged ? 'accountChanged' : 'invalid',
              },
          location.origin,
        )

        return true
      }

      const page =
        identity && !hasViewerChanged
          ? parseCirclePage(payload, identity.viewerId, circle, circleCursors)
          : undefined

      window.postMessage(
        page
          ? { marker, viewer: identity, page }
          : { marker, error: hasViewerChanged ? 'accountChanged' : 'invalid' },
        location.origin,
      )

      return true
    }

    if (
      location.hash?.startsWith(UNFOLLOW_FRAGMENT)
      && sequence >= viewer.switchedAt
    ) {
      const evidence = getUnfollowEvidence(path, payload, at)

      if (evidence) {
        window.postMessage(
          {
            channel: MEDIA_CAPTURE_CHANNEL,
            type: RELATIONSHIP_MESSAGES.unfollowEvidence,
            evidence,
          },
          location.origin,
        )
      }
    }

    if (
      bookmarkSource
      && location.href === href
      && path.endsWith('/Bookmarks')
      && sequence >= viewer.switchedAt
    ) {
      window.postMessage(
        {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: BOOKMARK_MESSAGES.bookmarkPage,
          viewerId,
          page: parseBookmarkPage(new URL(url, location.href), payload),
        },
        location.origin,
      )
    }

    if (location.hash === SYNC_FRAGMENT && sequence >= viewer.switchedAt) {
      const evidence = path.endsWith('/Following')
        ? parseFollowingPage(new URL(url, location.href), payload)
        : /\/(?:UserByScreenName|UserByRestId)$/.test(path)
          ? readFollowingTotal(payload)
          : undefined

      if (evidence) {
        window.postMessage(
          {
            channel: MEDIA_CAPTURE_CHANNEL,
            type: RELATIONSHIP_MESSAGES.followingSync,
            evidence,
          },
          location.origin,
        )
      }
    }

    return false
  }

  /**
   * Route transport failures only to the dedicated relationship document.
   * @param url - Observed X API request.
   * @param sequence - Request order before any account switch.
   * @param status - HTTP status, or zero when no response arrived.
   */
  function reportFollowingInterruption(
    url: string,
    sequence: number,
    status = 0,
  ) {
    if (
      (!resumeFollowing && !observeUnfollowRequests)
      || location.href !== href
      || sequence < viewer.switchedAt
      || (status !== 0 && status !== 408 && status < 500)
    ) {
      return
    }

    const path = new URL(url, location.href).pathname

    if (
      observeUnfollowRequests
      && /\/(?:UserByScreenName|UserByRestId|friendships\/destroy\.json)$/.test(
        path,
      )
    ) {
      window.postMessage(
        {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: RELATIONSHIP_MESSAGES.unfollowEvidence,
          evidence: { kind: UNFOLLOW_SIGNALS.network },
        },
        location.origin,
      )
    } else if (resumeFollowing && path.endsWith('/Following')) {
      window.postMessage(
        {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: RELATIONSHIP_MESSAGES.followingSync,
          evidence: { kind: 'network' },
        },
        location.origin,
      )
    }
  }

  /**
   * Report failed operations to the matching dedicated document.
   * @param url - Observed API request.
   * @param status - HTTP response code.
   */
  function reportHttpError(url: string, status: number) {
    if (
      circle
      && location.href === href
      && status >= 400
      && matchesOperation(new URL(url, location.href).pathname, circle)
    ) {
      window.postMessage(
        {
          marker,
          error:
            status === 429
              ? 'rateLimit'
              : status === 401 || status === 403
                ? 'denied'
                : 'invalid',
        },
        location.origin,
      )
    }

    if (
      bookmarkSource
      && location.href === href
      && status >= 400
      && new URL(url, location.href).pathname.endsWith('/Bookmarks')
    ) {
      window.postMessage(
        {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: BOOKMARK_MESSAGES.bookmarkPage,
        },
        location.origin,
      )
    }

    if (
      location.hash?.startsWith(UNFOLLOW_FRAGMENT)
      && status >= 400
      && status !== 408
      && status < 500
      && (status === 429
        || new URL(url, location.href).pathname.endsWith(
          '/friendships/destroy.json',
        ))
    ) {
      window.postMessage(
        {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: RELATIONSHIP_MESSAGES.unfollowEvidence,
          evidence: {
            kind:
              status === 429
                ? UNFOLLOW_RESULTS.limited
                : UNFOLLOW_RESULTS.failed,
          },
        },
        location.origin,
      )
    }
  }

  return {
    resumeFollowing,
    observeUnfollowRequests,
    reportHttpError,
    reportFollowingInterruption,
    publishJobResponse,
  }
}
