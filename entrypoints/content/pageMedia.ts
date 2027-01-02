import { cancelFrame, isUndefined, requestFrame } from '@ntnyq/utils'
import * as v from 'valibot'
import { shallowRef } from 'vue'
import { MEDIA_KINDS } from '~/constants/media'
import { REPLAY_RESOURCES } from '~/constants/replay'
import { MAX_CACHED_POSTS, MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { CaptureMessageSchema } from '~/schemas/media/capture'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import {
  isFinishedBroadcast,
  normalizeBroadcastReplay,
} from '~/utils/replay/broadcast'
import { normalizeReplayUrl } from '~/utils/replay/url'
import {
  extractBroadcastIdFromUrl,
  extractPostIdFromUrl,
  isBroadcastId,
} from '~/utils/video/identity'
import { mergePost } from '~/utils/video/media'
import {
  POST_BODY_SELECTOR,
  readArticleBroadcastIds,
  readArticleMedia,
  resolveArticlePostId,
} from './articleMedia'
import { observeEmbeddedPosts } from './embeddedPosts'
import { observeVideoPlaylists } from './videoPlaylists'
import type { ContentScriptContext } from '#imports'
import type { HlsVideoIdentity } from '~/schemas/replay/video'
import type { MediaPost, PageMediaSnapshot } from '~/types/video'
import type { BroadcastReplay } from '~/utils/replay/broadcast'

/**
 * Reads the HLS source X embeds in a standalone broadcast page before playback.
 *
 * @param broadcastId - Broadcast ID from the current page URL.
 * @returns The replay when the embedded metadata matches the current broadcast.
 */
function readPageBroadcastReplay(broadcastId: string) {
  const readMetaContent = (selector: string) =>
    document.head?.querySelector<HTMLMetaElement>(`meta[${selector}]`)?.content

  if (
    readMetaContent('name="twitter:text:broadcast_id"') !== broadcastId
    || !isFinishedBroadcast(
      readMetaContent('name="twitter:string:broadcast_state"'),
    )
  ) {
    return
  }

  return normalizeBroadcastReplay({
    post: {
      id: `broadcast-${broadcastId}`,
      broadcastId,
      media: [],
      text: readMetaContent('name="twitter:text:broadcast_title"'),
      author: readMetaContent('name="twitter:text:broadcaster_username"'),
      createdAt: readMetaContent('property="video:release_date"'),
    },
    playlist:
      normalizeReplayUrl(
        readMetaContent('property="og:video:secure_url"'),
        REPLAY_RESOURCES.playlist,
      ) ?? readMetaContent('property="og:video:url"'),
  })
}

/**
 * Creates a bounded media cache and a reactive snapshot for the current page.
 * Capture messages, replay requests, DOM scans, and teardown share the supplied context.
 *
 * @param ctx - WXT context controlling page events and resource invalidation.
 * @param onProfile - Receives embedded page data for profile extraction.
 * @param filterArticles - Reconciles hidden rows before distributing the shared scan.
 * @param onTweet - Receives public embedded posts for enabled reading features.
 * @returns The snapshot and operations for observing, scanning, and requesting captured posts.
 */
export function createPageMedia(
  ctx: ContentScriptContext,
  onProfile?: (payload: unknown) => void,
  filterArticles?: (articles: Element[]) => Element[],
  onTweet?: (tweet: Record<string, unknown>) => void,
) {
  const replayByPostId = new Map<string, BroadcastReplay>()
  const postById = new Map<
    string,
    { captured: MediaPost; display: MediaPost }
  >()
  const snapshot = shallowRef<PageMediaSnapshot>({
    posts: [],
    captureReady: false,
  })
  const visiblePostIds = new Set<string>()
  let pageReplay: BroadcastReplay | undefined
  let scanTimer: number | undefined
  let scanFrame: number | undefined
  // Navigation may precede the location-change callback in a single-page app.
  let scannedUrl: string | undefined
  /**
   * Shares one DOM traversal between inline controls and opted-in history.
   */
  const subscribers = new Set<(articles: Element[]) => void>()
  let observer: MutationObserver | undefined

  /**
   * Cancels the pending DOM scan and clears its scheduling marker.
   */
  function cancelScan() {
    window.clearTimeout(scanTimer)
    scanTimer = undefined

    if (!isUndefined(scanFrame)) {
      cancelFrame(scanFrame)
      scanFrame = undefined
    }
  }

  ctx.onInvalidated(cancelScan)
  const findPlaylist = observeVideoPlaylists(ctx, scheduleScan)

  /**
   * Refreshes a post's cache position and evicts the oldest entry when the cache is full.
   *
   * @param post - Normalized captured post or a direct-DOM fallback post.
   */
  function cachePost(post: MediaPost) {
    post = mergePost(postById.get(post.id)?.captured, post)

    // Redact playlist URLs once per capture. DOM rescans can reuse the same view.
    const display = post.media.some(item => item.hasHls)
      ? {
          ...post,
          media: post.media.map(({ hlsUrl, ...item }) => ({
            ...item,
            hasHls:
              item.kind === MEDIA_KINDS.video ? Boolean(hlsUrl) : item.hasHls,
          })),
        }
      : post

    postById.delete(post.id)
    postById.set(post.id, { captured: post, display })

    if (postById.size > MAX_CACHED_POSTS) {
      const oldestId = postById.keys().next().value

      if (oldestId) {
        postById.delete(oldestId)
      }
    }
  }

  /**
   * Update existing buttons without waiting for another DOM scan. A batched scan
   * still discovers newly inserted articles and buttons that need mounting.
   *
   * @param post - Newly captured post to merge into the page cache.
   */
  function capturePost(post: MediaPost) {
    cachePost(post)

    if (visiblePostIds.has(post.id) && post.media.length) {
      updateSnapshot(snapshot.value.currentPostId)
    }

    scheduleScan()
  }

  /**
   * Rebuilds the visible-post snapshot from captured data and direct media fallbacks.
   * Pending scans are cancelled and invalidated contexts perform no further DOM work.
   *
   * @returns The replay found in the current page metadata, if available.
   */
  function scan() {
    cancelScan()

    if (ctx.isInvalid) {
      return
    }

    scannedUrl = location.href
    visiblePostIds.clear()
    const broadcastId = extractBroadcastIdFromUrl(location.href)
    const currentPostId = broadcastId
      ? `broadcast-${broadcastId}`
      : extractPostIdFromUrl(location.href)

    pageReplay = broadcastId ? readPageBroadcastReplay(broadcastId) : undefined

    if (currentPostId) {
      visiblePostIds.add(currentPostId)
    }

    const nodes = [...document.querySelectorAll('article')]
    const articles = filterArticles?.(nodes) ?? nodes

    for (const article of articles) {
      const { ids, post } = readArticleMedia(
        article,
        currentPostId,
        id => postById.get(id)?.display,
        findPlaylist,
      )

      for (const id of ids) {
        visiblePostIds.add(id)
      }

      if (post) {
        cachePost(post)
      }
    }

    for (const id of visiblePostIds) {
      const relatedId = postById.get(id)?.display.relatedBroadcastId

      if (relatedId) {
        visiblePostIds.add(`broadcast-${relatedId}`)
      }
    }

    updateSnapshot(currentPostId)

    for (const notify of subscribers) {
      notify(articles)
    }

    return pageReplay
  }

  /**
   * Preserve timeline order even when captures arrive out of order.
   *
   * @param currentPostId - Post ID from the current route, when available.
   */
  function updateSnapshot(currentPostId: string | undefined) {
    const posts = [...visiblePostIds].flatMap(id => {
      const post =
        replayByPostId.get(id)?.post
        ?? (pageReplay?.post.id === id
          ? pageReplay.post
          : postById.get(id)?.display)

      return post && (post.media.length || post.broadcastId) ? [post] : []
    })
    const previous = snapshot.value

    if (
      currentPostId !== previous.currentPostId
      || posts.length !== previous.posts.length
      || posts.some((post, index) => {
        const previousPost = previous.posts[index]

        return (
          post !== previousPost
          && JSON.stringify(post) !== JSON.stringify(previousPost)
        )
      })
    ) {
      snapshot.value = { ...previous, currentPostId, posts }
    }
  }

  /**
   * Batch ordinary mutations. Scan video changes before the next paint, keeping
   * the timer as a fallback for tabs where animation frames are suspended.
   *
   * @param videoChanged - Whether a video mutation warrants a scan before the next paint.
   */
  function scheduleScan(videoChanged = false) {
    if (ctx.isInvalid) {
      return
    }

    if (isUndefined(scanTimer)) {
      // One page-lifetime cleanup replaces WXT's per-timeout registrations.
      scanTimer = window.setTimeout(scan, 120)
    }

    if (videoChanged && isUndefined(scanFrame)) {
      scanFrame = requestFrame(scan)
    }
  }

  /**
   * Requests cached posts from the capture script and schedules a page scan.
   */
  function requestCachedMedia() {
    if (ctx.isInvalid) {
      return
    }

    window.postMessage(
      { channel: MEDIA_CAPTURE_CHANNEL, type: CAPTURE_MESSAGES.ready },
      location.origin,
    )
    scheduleScan()
  }

  /**
   * Flush pending mutations before answering the popup, even in a throttled tab.
   * @param poll - Reuse a clean snapshot only during automatic refresh.
   * @returns The current visible media with playlist URLs redacted.
   */
  function readSnapshot(poll = false) {
    if (!poll || !snapshot.value.captureReady || scannedUrl !== location.href) {
      // The immediate scan cancels the fallback timer. New captures schedule their own scan.
      requestCachedMedia()
      scan()
    } else if (!observer || !isUndefined(scanTimer)) {
      scan()
    }

    return snapshot.value
  }

  observeEmbeddedPosts({
    signal: ctx.signal,
    onPost: capturePost,
    onProfile,
    onTweet,
  })

  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) {
      return
    }

    const message = v.safeParse(CaptureMessageSchema, event.data)

    if (!message.success) {
      return
    }

    const { output } = message

    if (output.type === CAPTURE_MESSAGES.captureReady) {
      if (!snapshot.value.captureReady) {
        snapshot.value = { ...snapshot.value, captureReady: true }
        requestCachedMedia()
      }
    } else if (output.type === CAPTURE_MESSAGES.post) {
      capturePost(output.post)
    } else {
      const { replay } = output

      replayByPostId.delete(replay.post.id)
      replayByPostId.set(replay.post.id, replay)

      const oldestReplayId = replayByPostId.keys().next().value

      if (replayByPostId.size > MAX_CACHED_POSTS && oldestReplayId) {
        replayByPostId.delete(oldestReplayId)
      }

      scheduleScan()
    }
  })
  ctx.addEventListener(window, 'wxt:locationchange', requestCachedMedia)
  ctx.addEventListener(document, 'loadedmetadata', () => scheduleScan(true), {
    capture: true,
  })
  requestCachedMedia()

  // Preferences can resolve before the first subscription creates the observer.
  let observeTimeline = false

  /**
   * Reconfigure the body subscription without dropping queued media mutations.
   * @param timeline - Whether timeline rows require disclosure and tab updates.
   */
  function observeBody(timeline = false) {
    observeTimeline = timeline
    // Viewer and author IDs may change in place even with row filtering disabled.
    const attributeFilter = [
      'src',
      'href',
      'data-href',
      MEDIA_KINDS.poster,
      'data-user-id',
    ]

    if (timeline) {
      attributeFilter.push('data-testid', 'aria-selected', 'data-entry-id')
    }

    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: timeline,
      attributeFilter,
    })
  }

  /**
   * Observes timeline mutations and invokes the subscriber after each completed scan.
   * The mutation observer is disconnected when the content-script context is invalidated.
   *
   * @param callback - Subscriber notified after the visible-post snapshot has been refreshed.
   */
  function observe(callback: (articles: Element[]) => void) {
    subscribers.add(callback)
    const unsubscribe = () => {
      subscribers.delete(callback)
    }

    if (observer) {
      scan()

      return unsubscribe
    }

    observer = new MutationObserver(records => {
      // Ignore clocks and counters that change without updating a reply body.
      if (
        records.length
        && records.every(
          record =>
            record.type === 'characterData'
            && !record.target.parentElement?.closest(
              // Disclosures can change in place without replacing their element.
              `${POST_BODY_SELECTOR},[data-testid="placementTracking"] span,[data-testid="trend"] span,[data-testid="UserCell"] span,article a:not([href*="/status/"])`,
            ),
        )
      ) {
        return
      }

      scheduleScan(
        records.some(
          ({ target }) =>
            target.nodeName === 'VIDEO' || target.nodeName === 'SOURCE',
        ),
      )
    })

    observeBody(observeTimeline)

    if (document.head) {
      observer.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['content'],
      })
    }

    ctx.onInvalidated(() => {
      observer?.disconnect()
      subscribers.clear()
    })
    scan()

    return unsubscribe
  }

  function resolveArticleEntryId(article: Element) {
    const postId = resolveArticlePostId(article, snapshot.value.currentPostId)

    if (postId && postById.get(postId)?.display.media.length) {
      return postId
    }

    const linkedBroadcastId = postId
      ? postById.get(postId)?.display.relatedBroadcastId
      : undefined
    const broadcastIds = linkedBroadcastId
      ? [linkedBroadcastId, ...readArticleBroadcastIds(article)]
      : readArticleBroadcastIds(article)
    const replayPostId = broadcastIds
      .map(id => `broadcast-${id}`)
      .find(id => replayByPostId.has(id))

    return replayPostId ?? postId
  }

  function findVisibleHlsVideo({
    postId,
    mediaIndex,
    mediaId,
  }: HlsVideoIdentity) {
    scan()
    const post = postById.get(postId)?.captured
    const media = post?.media[mediaIndex - 1]

    if (
      !ctx.isInvalid
      && visiblePostIds.has(postId)
      && post
      && media?.id === mediaId
      && media.kind === MEDIA_KINDS.video
      && isUndefined(media.unavailableReason)
      && media.hlsUrl
    ) {
      return {
        postId,
        mediaIndex,
        mediaId,
        author: post.author,
        createdAt: post.createdAt,
        sourceAuthor: media.sourceAuthor,
        sourcePostId: media.sourcePostId,
        playlist: media.hlsUrl,
      }
    }
  }

  function findVisibleReplay(broadcastId: unknown) {
    if (isBroadcastId(broadcastId)) {
      const scannedReplay = scan()

      const id = `broadcast-${broadcastId}`

      if (snapshot.value.posts.some(post => post.id === id)) {
        return (
          replayByPostId.get(id)
          ?? (scannedReplay?.post.id === id ? scannedReplay : undefined)
        )
      }
    }
  }

  return {
    snapshot,
    /**
     * Reuse validated media for off-screen thread members without exposing playlists.
     * @param id - Captured post identifier.
     * @returns Renderable media, or an empty list after eviction.
     */
    findReaderMedia: (id: string) => postById.get(id)?.display.media ?? [],
    resolveArticleEntryId,
    findVisibleReplay,
    findVisibleHlsVideo,
    readSnapshot,
    observe,
    observeBody,
    scheduleScan,
    scan,
    requestCachedMedia,
  }
}
