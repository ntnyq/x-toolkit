/* eslint-disable unicorn/no-this-outside-of-class -- Preserve native fetch/XHR receivers. */
import { isNull, safeParse } from '@ntnyq/utils'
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
import { BOOKMARK_FRAGMENT } from '~/features/bookmarks/constants'
import { parseBookmarkPage } from '~/features/bookmarks/utils/capture'
import { isBookmarkPath } from '~/features/bookmarks/utils/routes'
import {
  findGraphqlViewer,
  findResponseViewer,
  findViewer,
} from '~/features/browsing-history/utils/viewer'
import { readTimelineIdentity } from '~/features/browsing/utils/duplicates'
import { readPostAuthor } from '~/features/notes/utils/authors'
import { readReaderPost } from '~/features/reader/utils/posts'
import { UNFOLLOW_RESULTS } from '~/features/relationships/constants/following'
import { RELATIONSHIP_MESSAGES } from '~/features/relationships/constants/messages'
import {
  RELATIONSHIP_PATH,
  SYNC_FRAGMENT,
  UNFOLLOW_FRAGMENT,
} from '~/features/relationships/constants/sync'
import {
  parseFollowingPage,
  readFollowingTotal,
} from '~/features/relationships/utils/following'
import { parseRelationships } from '~/features/relationships/utils/model'
import { getUnfollowEvidence } from '~/features/relationships/utils/unfollow'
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
import { BOOKMARK_MESSAGES } from '~/schemas/bookmarks/messageTypes'
import { CaptureReadyRequestSchema } from '~/schemas/media/capture'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import {
  createBroadcastCapture,
  extractBroadcastMediaKey,
} from '~/utils/replay/broadcast'
import { extractPostIdFromUrl, isXUrl } from '~/utils/video/identity'
import { mergePost } from '~/utils/video/media'
import { extractMediaPosts } from '~/utils/video/posts'
import { observeEmbeddedPosts } from './content/embeddedPosts'
import type { TimelineIdentity } from '~/features/browsing/utils/duplicates'
import type { PostAuthor } from '~/features/notes/utils/authors'
import type { ReaderPost } from '~/features/reader/utils/posts'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { MediaPost } from '~/types/video'

/**
 * Bookkeeping associated with a successfully opened page XMLHttpRequest.
 */
interface XhrRequestState {
  /**
   * URL associated with one successful open call.
   */
  url: string
  /**
   * Releases the response observers installed by send.
   */
  cleanup?: () => void
}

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
    const automatic = location.hash === AUTO_FRAGMENT

    if (
      automatic
      && document.hidden
      && typeof window.requestAnimationFrame === 'function'
    ) {
      enableBackgroundFrames()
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
    const xhrRequests = new WeakMap<XMLHttpRequest, XhrRequestState>()
    let initialViewer: Viewer | undefined
    const adClients = claimAdPublisher()
    let readerEnabled = false
    let duplicatesEnabled = false
    let repliesEnabled = false
    let relationshipsEnabled = true
    let responseViewer: Viewer | undefined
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
          && (!automatic || !document.hidden || event.type !== 'click'))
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

    // Only this dedicated navigation can publish native bookmark responses.
    const bookmarkSource =
      location.hash?.startsWith(BOOKMARK_FRAGMENT)
      && isBookmarkPath(location.pathname)

    if (getInitialTarget(href)?.kind === 'thread') {
      const mode = new URL(href).searchParams.get('sort_replies')
      const controller = new AbortController()

      observeEmbeddedPosts({
        signal: controller.signal,
        onProfile(payload) {
          initialViewer ??= findGraphqlViewer(payload)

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
            responseViewer
              ?? initialViewer
              ?? findViewer(Reflect.get(window, '__INITIAL_STATE__')),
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

    let viewerSequence = 0
    let switchedAt = 0
    let viewerRequested = false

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

          if (viewerRequested && !responseViewer) {
            publishViewer()
          }
        }
      })

      observer.observe(document, { childList: true, subtree: true })
      document.addEventListener(
        'DOMContentLoaded',
        () => observer.disconnect(),
        { once: true },
      )
    }

    /**
     * Checks that a request targets an X/Twitter API endpoint outside direct messages.
     *
     * @param input - Absolute or page-relative request URL.
     * @returns Whether the response is eligible for public media extraction.
     */
    function isCaptureUrl(input: string) {
      try {
        const url = new URL(input, location.href)
        const path = decodeURIComponent(url.pathname)

        return (
          isXUrl(url.href)
          && (/^\/(?:i\/api|1\.1|2)\//.test(path)
            || (url.hostname === 'api.x.com'
              && (path === '/1.1/search/typeahead.json'
                || RELATIONSHIP_PATH.test(path)
                || /^\/graphql\/[^/]+\/(?:BroadcastQuery|TweetDetail|HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|ListTimeline|UserTweets|UserTweetsAndReplies|SearchTimeline|Bookmarks|TweetResultByRestId|tweetMediaViewerQuery|UserByScreenName|UserOriginalsTimeline|UserRepliesTimeline|Viewer)$/.test(
                  path,
                ))))
          && !/direct[_-]?messages|\/dm(?:\/|$)|\/graphql\/[^/]+\/dm/i.test(
            path,
          )
        )
      } catch {
        return false
      }
    }

    /**
     * Allows playback status responses that omit their JSON content type.
     *
     * @param input - URL of an eligible X API request.
     * @param contentType - Content-Type header supplied by the response.
     * @returns Whether the response can be parsed as JSON.
     */
    function shouldParseJson(input: string, contentType: string | null) {
      if (!isNull(contentType)) {
        return contentType.includes('json')
      }

      const url = new URL(input, location.href)

      return Boolean(extractBroadcastMediaKey(url.pathname))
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
      const viewer = findResponseViewer(path, payload)

      if (viewer) {
        if (sequence < viewerSequence) {
          return
        }

        viewerSequence = sequence
        const previous = (responseViewer ?? initialViewer)?.viewerId

        if (previous && previous !== viewer.viewerId) {
          switchedAt = sequence
        }

        responseViewer = viewer

        if (viewerRequested) {
          publishViewer()
        }

        return
      }

      if (
        location.hash?.startsWith(UNFOLLOW_FRAGMENT)
        && sequence >= switchedAt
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
        && sequence >= switchedAt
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

      if (location.hash === SYNC_FRAGMENT && sequence >= switchedAt) {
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

      // Reuse existing responses only. Never issue a search or change the active sort.
      if (
        sequence >= switchedAt
        && /\/(?:TweetDetail|SearchTimeline|search\/typeahead\.json)$/.test(
          path,
        )
      ) {
        const account =
          responseViewer
          ?? initialViewer
          ?? findViewer(Reflect.get(window, '__INITIAL_STATE__'))
        const check = observeCheck(
          location.href,
          new URL(url, location.href),
          payload,
          sequence,
          account,
          // Expire unmatched clicks after 30 seconds, including failed requests.
          expansion
            && expansion.target === extractPostIdFromUrl(location.href)
            && Date.now() - expansion.time < 30_000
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
        relationshipsEnabled && sequence >= switchedAt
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
        timeline && (detail ? repliesEnabled : duplicatesEnabled)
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

              if (readerEnabled) {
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

    const originalFetch = window.fetch

    /**
     * Stop the batch on rate limits or rejected native writes.
     * @param url - Observed API request.
     * @param status - HTTP response code.
     */
    function reportUnfollowError(url: string, status: number) {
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

    /**
     * Observes eligible JSON responses without replacing the native fetch promise.
     *
     * @param args - Request input and options forwarded unchanged to native fetch.
     * @returns The original fetch promise, including its native rejection behavior.
     * @throws When the native fetch invocation throws synchronously.
     */
    window.fetch = function (...args) {
      const promise = Reflect.apply(originalFetch, this, args)
      const input = args[0]
      const url = input instanceof Request ? input.url : String(input)

      if (isCaptureUrl(url)) {
        const sequence = ++requestSequence
        const at = Date.now()
        const viewerId = (responseViewer ?? initialViewer)?.viewerId
        const route = extractProfileHandleFromUrl(location.href)

        const flags = requestFlags(url, args[1]?.body)

        promise
          .then(async response => {
            const responseUrl = response.url || url

            reportUnfollowError(url, response.status)

            if (
              !response.ok
              || !isCaptureUrl(responseUrl)
              || !shouldParseJson(
                responseUrl,
                response.headers.get('content-type'),
              )
            ) {
              return
            }

            publishCapturedMedia(
              responseUrl,
              await response.clone().json(),
              sequence,
              at,
              viewerId,
              route,
              flags,
            )
          })
          .catch(() => {
            // Best-effort capture must never alter the page's requests.
          })
      }

      return promise
    }

    const originalOpen = XMLHttpRequest.prototype.open
    const originalSend = XMLHttpRequest.prototype.send

    /**
     * Records the request URL while preserving the native XHR receiver and arguments.
     *
     * @param method - HTTP method passed to the native open operation.
     * @param url - Request URL retained for response eligibility checks.
     * @param rest - Remaining native open arguments forwarded without modification.
     * @throws When the native open operation rejects its arguments or current state.
     */
    XMLHttpRequest.prototype.open = function (
      method,
      url,
      ...rest: [
        async?: boolean,
        username?: string | null,
        password?: string | null,
      ]
    ) {
      const previous = xhrRequests.get(this)
      const request: XhrRequestState = { url: String(url) }

      // Native open can synchronously dispatch readystatechange, whose handler
      // may call send before open returns.
      xhrRequests.set(this, request)

      try {
        const result = Reflect.apply(originalOpen, this, [method, url, ...rest])

        previous?.cleanup?.()

        return result
      } catch (error) {
        request.cleanup?.()

        if (xhrRequests.get(this) === request) {
          if (previous) {
            xhrRequests.set(this, previous)
          } else {
            xhrRequests.delete(this)
          }
        }

        throw error
      }
    }
    /**
     * Observes an eligible XHR response after load without changing native sending.
     *
     * @param args - Native send arguments, including the optional request body.
     * @throws When the native send operation fails for the current request state.
     */
    XMLHttpRequest.prototype.send = function (...args) {
      const request = xhrRequests.get(this)

      if (!request || !isCaptureUrl(request.url) || request.cleanup) {
        // A second send may throw while the original request is still pending.
        // Preserve that request's observer and the native exception.
        return Reflect.apply(originalSend, this, args)
      }

      /**
       * Releases observers after completion, failure, reopening, or a failed send.
       */
      const url = request.url
      const sequence = ++requestSequence
      const at = Date.now()
      const viewerId = (responseViewer ?? initialViewer)?.viewerId
      const flags = requestFlags(url, args[0])
      const route = extractProfileHandleFromUrl(location.href)
      const cleanup = () => {
        this.removeEventListener('load', onLoad)
        this.removeEventListener('loadend', cleanup)

        if (request.cleanup === cleanup) {
          request.cleanup = undefined
        }
      }

      /**
       * Publishes only the response belonging to this observed request.
       */
      function onLoad(this: XMLHttpRequest) {
        cleanup()

        if (xhrRequests.get(this) !== request) {
          return
        }

        try {
          const responseUrl = this.responseURL || url

          reportUnfollowError(url, this.status)

          if (
            this.status < 200
            || this.status >= 300
            || !isCaptureUrl(responseUrl)
          ) {
            return
          }

          if (this.responseType === 'json') {
            publishCapturedMedia(
              responseUrl,
              this.response,
              sequence,
              at,
              viewerId,
              route,
              flags,
            )
          } else if (
            (!this.responseType || this.responseType === 'text')
            && shouldParseJson(
              responseUrl,
              this.getResponseHeader('content-type'),
            )
          ) {
            const result = safeParse(this.responseText)

            if (result.success) {
              publishCapturedMedia(
                responseUrl,
                result.value,
                sequence,
                at,
                viewerId,
                route,
                flags,
              )
            }
          }
        } catch {
          // Non-JSON and unsupported responses are intentionally ignored.
        }
      }

      request.cleanup = cleanup
      this.addEventListener('load', onLoad, { once: true })
      this.addEventListener('loadend', cleanup, { once: true })

      try {
        return Reflect.apply(originalSend, this, args)
      } catch (error) {
        cleanup()

        throw error
      }
    }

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
        } else if (adClients.size < 16) {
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
        relationshipsEnabled = event.data.enabled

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
        readerEnabled = event.data.enabled
        duplicatesEnabled = event.data.duplicates
        repliesEnabled = event.data.replies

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
        viewerRequested = true
        publishViewer()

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
