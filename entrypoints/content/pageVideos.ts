import { filterFalsy, isUndefined, noop } from '@ntnyq/utils'
import { shallowRef } from 'vue'
import { MAX_CACHED_POSTS, VIDEO_CHANNEL } from '~/constants/video'
import { isRecord } from '~/utils/isRecord'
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
import { normalizePost } from '~/utils/video/posts'
import { isXGifPreview, normalizeVariants } from '~/utils/video/variants'
import { observeEmbeddedPosts } from './embeddedPosts'
import type { ContentScriptContext } from '#imports'
import type { PageVideos, VideoPost } from '~/types/video'
import type { BroadcastReplay } from '~/utils/replay/broadcast'

/**
 * Resolves an article's own post ID from analytics, timestamp, or media permalinks.
 * Quoted-post timestamp links are excluded when selecting the owning post.
 *
 * @param article - Timeline article whose owning post should be identified.
 * @param currentPostId - Post ID in the page URL, when available.
 * @returns The post identifier, or undefined when no supported permalink is found.
 */
export function getArticlePostId(
  article: Element,
  currentPostId?: string,
): string | undefined {
  const analytics = article.querySelector<HTMLAnchorElement>(
    '[role="group"] a[href*="/analytics"]',
  )

  const analyticsId = extractPostIdFromUrl(analytics?.href)

  if (analyticsId) {
    return analyticsId
  }

  for (const time of article.querySelectorAll('time')) {
    if (time.closest('[data-testid="quoteTweet"], [role="link"]')) {
      continue
    }

    const permalink = time.closest<HTMLAnchorElement>('a[href]')
    const postId = extractPostIdFromUrl(permalink?.href)

    if (postId) {
      return postId
    }
  }

  // Public post pages mark the timestamp permalink as current without a <time> element.
  if (currentPostId) {
    for (const link of article.querySelectorAll<HTMLAnchorElement>(
      'a[aria-current="page"][href*="/status/"]',
    )) {
      if (
        !link.closest('[data-testid="quoteTweet"], [role="link"]')
        && extractPostIdFromUrl(link.href) === currentPostId
      ) {
        return currentPostId
      }
    }
  }

  for (const link of article.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/status/"]',
  )) {
    const postId = extractPostIdFromUrl(link.href)

    if (postId && /\/(?:photo|video)\/\d+$/.test(new URL(link.href).pathname)) {
      return postId
    }
  }
}

/**
 * Extracts broadcast IDs from links embedded in a timeline article.
 *
 * @param article - Timeline article containing broadcast links.
 * @returns Valid broadcast IDs in link order.
 */
function getArticleBroadcastIds(article: Element) {
  return filterFalsy(
    [
      ...article.querySelectorAll<HTMLAnchorElement>(
        'a[href*="/i/broadcasts/"]',
      ),
    ].map(link => extractBroadcastIdFromUrl(link.href)),
  )
}

/**
 * Reads the HLS source X embeds in a standalone broadcast page before playback.
 *
 * @param broadcastId - Broadcast ID from the current page URL.
 * @returns The replay when the embedded metadata matches the current broadcast.
 */
function getPageBroadcastReplay(broadcastId: string) {
  const content = (selector: string) =>
    document.head?.querySelector<HTMLMetaElement>(`meta[${selector}]`)?.content

  if (
    content('name="twitter:text:broadcast_id"') !== broadcastId
    || !isFinishedBroadcast(content('name="twitter:string:broadcast_state"'))
  ) {
    return
  }

  return normalizeBroadcastReplay({
    post: {
      id: `broadcast-${broadcastId}`,
      broadcastId,
      media: [],
      text: content('name="twitter:text:broadcast_title"'),
      author: content('name="twitter:text:broadcaster_username"'),
      createdAt: content('property="video:release_date"'),
    },
    playlist:
      normalizeReplayUrl(content('property="og:video:secure_url"'), 'playlist')
      ?? content('property="og:video:url"'),
  })
}

/**
 * Creates a bounded video cache and a reactive snapshot for the current page.
 * Capture messages, replay requests, DOM scans, and teardown share the supplied context.
 *
 * @param ctx - WXT context controlling page events and resource invalidation.
 * @returns The snapshot and operations for observing, scanning, and requesting captured posts.
 */
export function createPageVideos(ctx: ContentScriptContext) {
  const replays = new Map<string, BroadcastReplay>()
  const cache = new Map<string, VideoPost>()
  const snapshot = shallowRef<PageVideos>({ posts: [], captureReady: false })
  const visibleIds = new Set<string>()
  let pageReplay: BroadcastReplay | undefined
  let scanTimer: number | undefined
  let scanFrame: number | undefined
  /**
   * Provides a no-op scan observer until a consumer subscribes.
   */
  let onScan = noop

  /**
   * Cancels the pending DOM scan and clears its scheduling marker.
   */
  function cancelScan() {
    window.clearTimeout(scanTimer)
    scanTimer = undefined

    if (!isUndefined(scanFrame)) {
      window.cancelAnimationFrame(scanFrame)
      scanFrame = undefined
    }
  }

  ctx.onInvalidated(cancelScan)

  /**
   * Refreshes a post's cache position and evicts the oldest entry when the cache is full.
   *
   * @param post - Normalized captured post or a direct-DOM fallback post.
   */
  function remember(post: VideoPost) {
    const previous = cache.get(post.id)

    if (previous) {
      post.media = post.media.length ? post.media : previous.media

      if (previous.relatedBroadcastId) {
        post.relatedBroadcastId ??= previous.relatedBroadcastId
      }
    }

    cache.delete(post.id)
    cache.set(post.id, post)

    if (cache.size > MAX_CACHED_POSTS) {
      const oldestId = cache.keys().next().value

      if (oldestId) {
        cache.delete(oldestId)
      }
    }
  }

  /**
   * Update existing buttons without waiting for another DOM scan. A batched scan
   * still discovers newly inserted articles and buttons that need mounting.
   */
  function capturePost(post: VideoPost) {
    remember(post)

    if (visibleIds.has(post.id) && post.media.length) {
      updateSnapshot(snapshot.value.currentPostId)
    }

    scheduleScan()
  }

  /**
   * Rebuilds the visible-post snapshot from captured data and safe direct-video fallbacks.
   * Pending scans are cancelled and invalidated contexts perform no further DOM work.
   *
   * @returns The replay found in the current page metadata, if available.
   */
  function scan() {
    cancelScan()

    if (ctx.isInvalid) {
      return
    }

    visibleIds.clear()
    const broadcastId = extractBroadcastIdFromUrl(location.href)
    const currentPostId = broadcastId
      ? `broadcast-${broadcastId}`
      : extractPostIdFromUrl(location.href)

    pageReplay = broadcastId ? getPageBroadcastReplay(broadcastId) : undefined

    if (currentPostId) {
      visibleIds.add(currentPostId)
    }

    for (const article of document.querySelectorAll('article')) {
      const postId = getArticlePostId(article, currentPostId)

      for (const id of getArticleBroadcastIds(article)) {
        visibleIds.add(`broadcast-${id}`)
      }

      if (postId) {
        visibleIds.add(postId)
      }

      // Include quoted posts with explicit permalinks without assigning their
      // media to the outer post.
      const otherPostLinks: HTMLAnchorElement[] = []

      for (const link of article.querySelectorAll<HTMLAnchorElement>(
        'a[href*="/status/"]',
      )) {
        const linkedId = extractPostIdFromUrl(link.href)

        if (linkedId && cache.has(linkedId)) {
          visibleIds.add(linkedId)
        }

        if (linkedId && linkedId !== postId) {
          otherPostLinks.push(link)
        }
      }

      if (
        !postId
        || otherPostLinks.length > 1
        || cache.get(postId)?.media.some(media => !media.id.startsWith('dom-'))
      ) {
        continue
      }

      const [otherPostLink] = otherPostLinks
      const media = [...article.querySelectorAll('video')].flatMap(
        (video, index) => {
          if (video.closest('[data-testid="quoteTweet"], [role="link"]')) {
            return []
          }

          const variants = normalizeVariants(
            [
              video.currentSrc,
              video.src,
              ...[...video.querySelectorAll('source')].map(
                source => source.src,
              ),
            ].map(url => ({
              url,
            })),
          )

          if (!variants.length) {
            return []
          }

          const kind = variants.every(variant =>
            isXGifPreview(variant.url, video.poster),
          )
            ? 'animated_gif'
            : undefined

          // X can credit the original post inside a shared GIF's player.
          if (otherPostLink) {
            const player =
              video.closest('[data-testid="videoPlayer"]')
              ?? video.parentElement

            if (
              !kind
              || player === article
              || !player?.contains(otherPostLink)
            ) {
              return []
            }
          }

          return [
            {
              id: `dom-${index}`,
              variants,
              hasHls: false,
              kind,
            },
          ]
        },
      )

      if (media.length) {
        const post = normalizePost({
          id: postId,
          text:
            article.querySelector('[data-testid="tweetText"]')?.textContent
            ?? '',
          media,
        })

        if (post) {
          remember(post)
        }
      }
    }

    for (const id of visibleIds) {
      const relatedId = cache.get(id)?.relatedBroadcastId

      if (relatedId) {
        visibleIds.add(`broadcast-${relatedId}`)
      }
    }

    updateSnapshot(currentPostId)
    onScan()

    return pageReplay
  }

  /** Preserve timeline order even when captures arrive out of order. */
  function updateSnapshot(currentPostId: string | undefined) {
    const posts = [...visibleIds].flatMap(id => {
      const post =
        replays.get(id)?.post
        ?? (pageReplay?.post.id === id ? pageReplay.post : cache.get(id))

      return post && (post.media.length || post.broadcastId) ? [post] : []
    })
    const previous = snapshot.value

    if (
      currentPostId !== previous.currentPostId
      || posts.length !== previous.posts.length
      || posts.some((post, index) => {
        const old = previous.posts[index]

        return post !== old && JSON.stringify(post) !== JSON.stringify(old)
      })
    ) {
      snapshot.value = { ...previous, currentPostId, posts }
    }
  }

  /**
   * Batch ordinary mutations. Scan video changes before the next paint, keeping
   * the timer as a fallback for tabs where animation frames are suspended.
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
      scanFrame = window.requestAnimationFrame(scan)
    }
  }

  /**
   * Requests cached posts from the capture script and schedules a page scan.
   */
  function requestReplay() {
    if (ctx.isInvalid) {
      return
    }

    window.postMessage(
      { channel: VIDEO_CHANNEL, type: 'ready' },
      location.origin,
    )
    scheduleScan()
  }

  observeEmbeddedPosts(ctx.signal, capturePost)

  ctx.addEventListener(window, 'message', (event: MessageEvent<unknown>) => {
    if (
      event.source !== window
      || event.origin !== location.origin
      || !isRecord(event.data)
      || event.data['channel'] !== VIDEO_CHANNEL
    ) {
      return
    }

    if (event.data['type'] === 'capture-ready') {
      if (!snapshot.value.captureReady) {
        snapshot.value = { ...snapshot.value, captureReady: true }
        requestReplay()
      }
    } else if (event.data['type'] === 'post') {
      const post = normalizePost(event.data['post'])

      if (post && !post.broadcastId) {
        capturePost(post)
      }
    } else if (event.data['type'] === 'broadcast-replay') {
      const replay = normalizeBroadcastReplay(event.data['replay'])

      if (replay) {
        replays.delete(replay.post.id)
        replays.set(replay.post.id, replay)

        const oldest = replays.keys().next().value

        if (replays.size > MAX_CACHED_POSTS && oldest) {
          replays.delete(oldest)
        }

        scheduleScan()
      }
    }
  })
  ctx.addEventListener(window, 'wxt:locationchange', requestReplay)
  ctx.addEventListener(document, 'loadedmetadata', () => scheduleScan(true), {
    capture: true,
  })
  requestReplay()

  /**
   * Observes timeline mutations and invokes the subscriber after each completed scan.
   * The mutation observer is disconnected when the content-script context is invalidated.
   *
   * @param callback - Subscriber notified after the visible-post snapshot has been refreshed.
   */
  function observe(callback: () => void) {
    onScan = callback
    const observer = new MutationObserver(records => {
      scheduleScan(
        records.some(
          ({ target }) =>
            target.nodeName === 'VIDEO' || target.nodeName === 'SOURCE',
        ),
      )
    })

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'href', 'poster'],
    })

    if (document.head) {
      observer.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['content'],
      })
    }

    ctx.onInvalidated(() => observer.disconnect())
    scan()
  }

  function getArticleVideoId(article: Element) {
    const postId = getArticlePostId(article, snapshot.value.currentPostId)

    if (postId && cache.get(postId)?.media.length) {
      return postId
    }

    const linked = postId ? cache.get(postId)?.relatedBroadcastId : undefined
    const candidates = linked
      ? [linked, ...getArticleBroadcastIds(article)]
      : getArticleBroadcastIds(article)
    const replay = candidates
      .map(id => `broadcast-${id}`)
      .find(id => replays.has(id))

    return replay ?? postId
  }

  function getReplay(broadcastId: unknown) {
    if (isBroadcastId(broadcastId)) {
      const pageReplay = scan()

      const id = `broadcast-${broadcastId}`

      if (snapshot.value.posts.some(post => post.id === id)) {
        return (
          replays.get(id)
          ?? (pageReplay?.post.id === id ? pageReplay : undefined)
        )
      }
    }
  }

  return {
    snapshot,
    getArticleVideoId,
    getReplay,
    observe,
    scan,
    requestReplay,
  }
}
