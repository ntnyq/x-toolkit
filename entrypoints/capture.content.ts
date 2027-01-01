import * as v from 'valibot'
import { defineContentScript } from '#imports'
import {
  MAX_CACHED_POSTS,
  MEDIA_CAPTURE_CHANNEL,
  MIN_CAPTURE_REPLY_INTERVAL_MS,
  X_MATCHES,
} from '~/constants/video'
import {
  AdSubscriptionSchema,
  claimAdPublisher,
} from '~/features/ad-stats/utils/bridge'
import { readRequestFlags } from '~/features/ad-stats/utils/diagnostics'
import { readAdTimeline } from '~/features/ad-stats/utils/signals'
import {
  extractProfileAndPosts,
  extractProfileHandleFromUrl,
} from '~/features/archive/utils/sources/pageCapture'
import { readTimelineIdentity } from '~/features/browsing/utils/duplicates'
import { findCircleSource } from '~/features/interaction-circle/utils/route'
import { readPostAuthor } from '~/features/notes/utils/authors'
import { readReaderPost } from '~/features/reader/utils/posts'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import { parseRelationships } from '~/features/relationships/utils/model'
import { REPLY_SORTS } from '~/features/visibility/constants/automatic'
import {
  AUTO_FRAGMENT,
  SPAM_LABEL,
  VISIBILITY_MESSAGES,
} from '~/features/visibility/constants/checks'
import { getCheck } from '~/features/visibility/utils/checks'
import { enableBackgroundFrames } from '~/features/visibility/utils/frames'
import { getInitialTarget } from '~/features/visibility/utils/local'
import { createPassiveObserver } from '~/features/visibility/utils/passive'
import { CaptureReadyRequestSchema } from '~/schemas/media/capture'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { createBroadcastCapture } from '~/utils/replay/broadcast'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import { mergePost } from '~/utils/video/media'
import { extractMediaPosts } from '~/utils/video/posts'
import { createCaptureJobs } from './content/captureJobs'
import { observeCaptureTransport } from './content/captureTransport'
import { createCaptureViewer } from './content/captureViewer'
import { observeEmbeddedPosts } from './content/embeddedPosts'
import type { TimelineIdentity } from '~/features/browsing/utils/duplicates'
import type { PostAuthor } from '~/features/notes/utils/authors'
import type { ReaderPost } from '~/features/reader/utils/posts'
import type { MediaPost } from '~/types/video'

/**
 * Expire unmatched reply expansions even when the request failed.
 */
const REPLY_EXPANSION_TIMEOUT_MS = 30_000

/**
 * Bound diagnostic subscriptions to the current document.
 */
const MAX_AD_CLIENTS = 16

/**
 * Installs capture in the page's main world so it can observe responses returned to X.
 */
export default defineContentScript({
  matches: X_MATCHES,
  runAt: 'document_start',
  world: 'MAIN',
  /**
   * Installs page-world response observers and announces readiness to the isolated script.
   * Native fetch promises and XHR receivers are preserved while capture remains best-effort.
   */
  main() {
    const circle = findCircleSource(location.hash)
    const viewer = createCaptureViewer(!!circle)
    const {
      resumeFollowing,
      observeUnfollowRequests,
      reportHttpError,
      reportFollowingInterruption,
      publishJobResponse,
    } = createCaptureJobs(viewer, circle)
    const marker = location.hash
    const isAutomatic = location.hash === AUTO_FRAGMENT || !!circle

    if (
      isAutomatic
      && document.hidden
      && typeof window.requestAnimationFrame === 'function'
    ) {
      enableBackgroundFrames(circle ? marker : undefined)
    }

    const target = getCheck(location.href)
    const observeCheck = createPassiveObserver(target)
    const postById = new Map<string, MediaPost>()
    const broadcastCapture = createBroadcastCapture(replay => {
      window.postMessage(
        {
          channel: MEDIA_CAPTURE_CHANNEL,
          type: CAPTURE_MESSAGES.broadcastReplay,
          replay,
        },
        location.origin,
      )
    })

    const adClients = claimAdPublisher()
    let isReaderEnabled = false
    let isDuplicatesEnabled = false
    let isRepliesEnabled = false
    let isRelationshipsEnabled = true

    // Request sequence breaks ties when multiple viewer requests start in one millisecond.
    let requestSequence = 0
    // Keep only the thread and request boundary of a manual or automatic expansion.
    let expansion:
      | { target: string; sequence: number; time: number }
      | undefined

    /**
     * Some X layouts expand on keydown and remove the button before click.
     * Record only trusted activations. The matching cursor confirms the branch.
     *
     * @param event - Pointer click or keyboard activation on the expansion button.
     */
    function onReplyExpansion(event: MouseEvent | KeyboardEvent) {
      if (
        'key' in event
        && (event.repeat
          || event.isComposing
          || event.altKey
          || event.ctrlKey
          || event.metaKey
          || event.shiftKey
          || (event.key !== 'Enter' && event.key !== ' '))
      ) {
        return
      }

      if (
        (!event.isTrusted
          && (!isAutomatic || !document.hidden || event.type !== 'click'))
        || !(event.target instanceof Element)
      ) {
        return
      }

      const target = extractPostIdFromUrl(location.href)
      const button =
        target && event.target.closest('main button, main [role="button"]')
      const label =
        button
        && (button.getAttribute('aria-label') || button.textContent)?.trim()

      if (target && label && SPAM_LABEL.test(label)) {
        expansion = { target, sequence: requestSequence, time: Date.now() }
      }
    }

    window.addEventListener('click', onReplyExpansion, true)
    window.addEventListener('keydown', onReplyExpansion, true)
    // Relay streams the first page before fetching cursor pages. Keep the
    // cursor chain in the main world, just like subsequent TweetDetail pages.
    const href = location.href

    if (getInitialTarget(href)?.kind === 'thread') {
      const mode = new URL(href).searchParams.get('sort_replies')
      const controller = new AbortController()

      observeEmbeddedPosts({
        signal: controller.signal,
        onProfile(payload) {
          viewer.observeProfile(payload)

          if (
            mode
            && mode !== REPLY_SORTS.recency
            && mode !== REPLY_SORTS.relevance
          ) {
            return
          }

          const check = observeCheck(
            href,
            mode === REPLY_SORTS.recency
              ? REPLY_SORTS.recency
              : REPLY_SORTS.relevance,
            payload,
            0,
            viewer.resolveViewer(),
          )

          if (check) {
            controller.abort()
            window.postMessage(
              {
                channel: MEDIA_CAPTURE_CHANNEL,
                type: VISIBILITY_MESSAGES.check,
                check,
              },
              location.origin,
            )
          }
        },
      })
    }

    /**
     * Handles account responses separately from media and public profile results.
     *
     * @param url - URL of the observed X request.
     * @param payload - Parsed JSON response body from an eligible fetch or XHR request.
     * @param sequence - Monotonic request order for this document.
     * @param at - Request start time in milliseconds.
     * @param viewerId - Account known when the request started.
     * @param route - Profile handle at request time, used to discard stale profile results.
     * @param flags - Boolean timeline request states without raw request data.
     */
    function publishCapturedMedia(
      url: string,
      payload: unknown,
      sequence: number,
      at: number,
      viewerId?: string,
      route?: string,
      flags?: ReturnType<typeof readRequestFlags>,
    ) {
      const path = new URL(url, location.href).pathname

      if (
        viewer.acceptViewer(path, payload, sequence)
        || publishJobResponse(url, path, payload, sequence, at, viewerId)
      ) {
        return
      }

      // Reuse existing responses only. Never issue a search or change the active sort.
      if (
        sequence >= viewer.switchedAt
        && /\/(?:TweetDetail|SearchTimeline|search\/typeahead\.json)$/.test(
          path,
        )
      ) {
        const account = viewer.resolveViewer()
        const check = observeCheck(
          location.href,
          new URL(url, location.href),
          payload,
          sequence,
          account,
          expansion
            && expansion.target === extractPostIdFromUrl(location.href)
            && Date.now() - expansion.time < REPLY_EXPANSION_TIMEOUT_MS
            ? expansion.sequence
            : undefined,
        )

        if (check) {
          window.postMessage(
            {
              channel: MEDIA_CAPTURE_CHANNEL,
              type: VISIBILITY_MESSAGES.check,
              check,
            },
            location.origin,
          )
        }
      }

      const items =
        isRelationshipsEnabled && sequence >= viewer.switchedAt
          ? parseRelationships(path, payload, at)
          : []

      for (let i = 0; i < items.length; i += 100) {
        window.postMessage(
          {
            channel: MEDIA_CAPTURE_CHANNEL,
            type: CAPTURE_MESSAGES.relationships,
            viewerId,
            items: items.slice(i, i + 100),
          },
          location.origin,
        )
      }

      if (
        route
        && route === extractProfileHandleFromUrl(location.href)
        && /\/(?:UserByScreenName|UserOriginalsTimeline|UserRepliesTimeline|UserTweets|UserTweetsAndReplies|UserMedia)$/.test(
          path,
        )
      ) {
        const result = extractProfileAndPosts(payload, route)

        if (result) {
          for (let i = 0; i < Math.max(1, result.posts.length); i += 100) {
            window.postMessage(
              {
                channel: MEDIA_CAPTURE_CHANNEL,
                type: CAPTURE_MESSAGES.profile,
                route,
                profile: result.profile,
                signals: i === 0 ? result.signals : undefined,
                posts: result.posts.slice(i, i + 100),
              },
              location.origin,
            )
          }
        }
      }

      broadcastCapture.handleResponse(new URL(url, location.href).href, payload)

      const adTimeline = adClients?.size && readAdTimeline(path, payload, flags)

      if (adTimeline && adClients) {
        for (const client of adClients) {
          window.postMessage({ client, report: adTimeline }, location.origin)
        }
      }

      const authors: PostAuthor[] = []
      const readerPosts: ReaderPost[] = []
      const identities: TimelineIdentity[] = []
      const timeline =
        /\/(?:TweetDetail|HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|ListTimeline)$/.test(
          path,
        )
      const detail = path.endsWith('/TweetDetail')
      const captureIdentities =
        timeline && (detail ? isRepliesEnabled : isDuplicatesEnabled)
      const publicPosts =
        timeline
        || /\/(?:TweetResultByRestId|UserTweets|UserTweetsAndReplies|SearchTimeline|Bookmarks)$/.test(
          path,
        )
      const posts = extractMediaPosts(
        payload,
        publicPosts
          ? tweet => {
              const author = readPostAuthor(tweet)

              if (author) {
                authors.push(author)
              }

              if (isReaderEnabled) {
                const post = readReaderPost(tweet)

                if (post) {
                  readerPosts.push(post)
                }
              }

              if (!captureIdentities) {
                return
              }

              const identity = readTimelineIdentity(tweet, detail)

              if (identity) {
                identities.push(identity)
              }
            }
          : undefined,
      )

      // Match the batch limit validated by the isolated post author receiver.
      for (let i = 0; i < authors.length; i += 100) {
        window.postMessage(
          {
            channel: MEDIA_CAPTURE_CHANNEL,
            type: CAPTURE_MESSAGES.postAuthors,
            items: authors.slice(i, i + 100),
          },
          location.origin,
        )
      }

      // Long notes can exceed the preview limit by orders of magnitude.
      // Use smaller batches than the metadata-only timeline bridge.
      for (let i = 0; i < readerPosts.length; i += 25) {
        window.postMessage(
          {
            channel: MEDIA_CAPTURE_CHANNEL,
            type: CAPTURE_MESSAGES.readerPosts,
            items: readerPosts.slice(i, i + 25),
          },
          location.origin,
        )
      }

      for (let i = 0; i < identities.length; i += 100) {
        window.postMessage(
          {
            channel: MEDIA_CAPTURE_CHANNEL,
            type: CAPTURE_MESSAGES.timelineIdentities,
            items: identities.slice(i, i + 100),
          },
          location.origin,
        )
      }

      for (const captured of posts) {
        const post = mergePost(postById.get(captured.id), captured)

        postById.delete(post.id)
        postById.set(post.id, post)

        if (postById.size > MAX_CACHED_POSTS) {
          const oldestId = postById.keys().next().value

          if (oldestId) {
            postById.delete(oldestId)
          }
        }

        window.postMessage(
          { channel: MEDIA_CAPTURE_CHANNEL, type: CAPTURE_MESSAGES.post, post },
          location.origin,
        )
      }
    }

    /**
     * @param url - Validated request URL.
     * @param body - Original body without consuming request streams.
     * @returns Only statuses for supported operations when ad diagnostics are active.
     */
    function requestFlags(url: string, body: unknown) {
      if (
        adClients?.size
        && /\/(?:HomeTimeline|HomeLatestTimeline|SearchTimeline|TweetDetail)$/.test(
          new URL(url, location.href).pathname,
        )
      ) {
        return readRequestFlags(url, body)
      }
    }

    observeCaptureTransport({
      circle,
      resumeFollowing,
      observeUnfollowRequests,
      nextSequence: () => ++requestSequence,
      getViewerId: () => viewer.viewerId,
      requestFlags,
      reportFollowingInterruption,
      reportHttpError,
      publishCapturedMedia,
    })

    let lastCaptureReplyMs = 0

    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (event.source !== window || event.origin !== location.origin) {
        return
      }

      if (adClients && v.is(AdSubscriptionSchema, event.data)) {
        const { client, enabled } = event.data

        // Deduplicate readiness messages and limit delivery to 16 clients per page.
        if (!enabled) {
          adClients.delete(client)
        } else if (adClients.size < MAX_AD_CLIENTS) {
          adClients.add(client)
        }

        return
      }

      if (
        v.is(
          v.object({
            channel: v.literal(MEDIA_CAPTURE_CHANNEL),
            type: v.literal(RELATIONSHIP_MESSAGES.relationshipsEnabled),
            enabled: v.boolean(),
          }),
          event.data,
        )
      ) {
        isRelationshipsEnabled = event.data.enabled

        return
      }

      if (
        v.is(
          v.object({
            channel: v.literal(MEDIA_CAPTURE_CHANNEL),
            type: v.literal(CAPTURE_MESSAGES.readerEnabled),
            enabled: v.boolean(),
            duplicates: v.boolean(),
            replies: v.boolean(),
          }),
          event.data,
        )
      ) {
        isReaderEnabled = event.data.enabled
        isDuplicatesEnabled = event.data.duplicates
        isRepliesEnabled = event.data.replies

        return
      }

      // Account navigation can hydrate after the initial rate-limited media handshake.
      if (
        v.is(
          v.object({
            channel: v.literal(MEDIA_CAPTURE_CHANNEL),
            type: v.literal(CAPTURE_MESSAGES.requestViewer),
          }),
          event.data,
        )
      ) {
        viewer.requestViewer()

        return
      }

      if (
        !v.is(CaptureReadyRequestSchema, event.data)
        || Date.now() - lastCaptureReplyMs < MIN_CAPTURE_REPLY_INTERVAL_MS
      ) {
        return
      }

      lastCaptureReplyMs = Date.now()
      window.postMessage(
        { channel: MEDIA_CAPTURE_CHANNEL, type: CAPTURE_MESSAGES.captureReady },
        location.origin,
      )

      broadcastCapture.republishCachedReplays()

      for (const post of postById.values()) {
        window.postMessage(
          { channel: MEDIA_CAPTURE_CHANNEL, type: CAPTURE_MESSAGES.post, post },
          location.origin,
        )
      }
    })
    window.postMessage(
      { channel: MEDIA_CAPTURE_CHANNEL, type: CAPTURE_MESSAGES.captureReady },
      location.origin,
    )
  },
})
