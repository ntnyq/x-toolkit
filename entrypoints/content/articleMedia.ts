import { filterFalsy } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import {
  extractBroadcastIdFromUrl,
  extractPostIdFromUrl,
  normalizeMediaId,
} from '~/utils/video/identity'
import { normalizePost } from '~/utils/video/posts'
import { isXGifPreview, normalizeVariants } from '~/utils/video/variants'
import type { MediaPost } from '~/types/video'
import type { observeVideoPlaylists } from './videoPlaylists'

/**
 * Checks for quoted content in both X layouts. A role="link" wrapper outside
 * the article can belong to the timeline itself, so only match cards inside it.
 *
 * @param element - Player, menu, or parent of a permalink that may itself have role="link".
 * @returns Whether a quote or embedded card owns the element.
 */
export function isQuotedContent(element: Element | null) {
  return Boolean(
    element?.closest(
      '[data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"], article [role="link"]',
    ),
  )
}

/**
 * Classic bodies, redesigned timeline text without its sibling Show more
 * button, and the standalone detail body that lacks a generated text ID.
 */
export const POST_BODY_SELECTOR =
  '[data-testid="tweetText"], div[lang][dir] > span[id$="-text"], div[lang][dir].text-lead.whitespace-pre-wrap'

/**
 * Locate the outer post's text without reading an embedded card or quote.
 * @param article - Timeline row or detail article.
 * @returns The visible text container when present.
 */
export function findPostBody(article: Element) {
  for (const body of article.querySelectorAll(POST_BODY_SELECTOR)) {
    if (body.closest('article') === article && !isQuotedContent(body)) {
      return body
    }
  }
}

/**
 * Identify a collapsed outer body before using its text for comparison.
 * @param article - Timeline row or detail article.
 * @returns Whether X offers an inline expansion for this post.
 */
export function isPostTruncated(article: Element) {
  const button = article.querySelector(
    '[data-testid="tweet-text-show-more-link"], div[lang][dir] > span[id$="-text"] + button[lang]',
  )

  return !!button && !isQuotedContent(button)
}

/**
 * More menu trigger shared by the classic and redesigned action headers.
 */
export const POST_MENU_SELECTOR =
  '[data-testid="caret"], [data-slot="xds-menu-trigger"]:has(use[href="#icon-more-dots-hor"])'

/**
 * Resolve a menu click without attaching actions to an embedded quote.
 * @param target - Original click target in the light DOM.
 * @returns The outer article when its own More control was activated.
 */
export function findMenuArticle(target: Element) {
  const trigger = target.closest(POST_MENU_SELECTOR)

  return trigger && !isQuotedContent(trigger)
    ? trigger.closest('article')
    : null
}

/**
 * Close the redesigned menu through its expanded trigger. Classic menus
 * dismiss on an outside click.
 * @param item - Extension action inside the active menu.
 */
export function closePostMenu(item: HTMLElement) {
  const id = item.closest('[role="menu"]')?.getAttribute('aria-labelledby')
  const trigger =
    id
    && [
      ...document.querySelectorAll<HTMLElement>(
        '[data-slot="xds-menu-trigger"][aria-expanded="true"]',
      ),
    ].find(button => button.id === id && findMenuArticle(button))

  if (trigger) {
    trigger.click()
  } else {
    document.body.click()
  }
}

/**
 * Resolves the post ID from a timeline wrapper, analytics, timestamp, or media link.
 * Excludes timestamp and media links inside quoted posts.
 *
 * @param article - Timeline article whose owning post should be identified.
 * @param currentPostId - Post ID in the page URL, when available.
 * @returns The post identifier, or undefined when no supported permalink is found.
 */
export function resolveArticlePostId(
  article: Element,
  currentPostId?: string,
): string | undefined {
  return resolveArticlePermalink(article, currentPostId)?.id
}

/**
 * Preserve the exact source of the owning ID so link sharing can use its
 * handle without searching other links in the body or an embedded quote.
 * @param article - Outer post to inspect.
 * @param currentPostId - Detail route used to verify a public timestamp.
 * @returns Matching post ID and original URL when identifiable.
 */
export function resolveArticlePermalink(
  article: Element,
  currentPostId?: string,
) {
  // Some timelines put the post URL on a clickable wrapper around the article.
  const wrapper = article.parentElement

  if (
    wrapper?.matches('[role="link"][data-href]')
    && !isQuotedContent(wrapper)
  ) {
    const source = wrapper.dataset['href']
    const href =
      source && /^\/(?:\w+|i\/web)\/status\//.test(source)
        ? location.origin + source
        : source
    const postId = extractPostIdFromUrl(href)

    if (href && postId) {
      return {
        id: postId,
        href,
      }
    }
  }

  const analytics = article.querySelector<HTMLAnchorElement>(
    '[role="group"] a[href*="/analytics"]',
  )

  const analyticsId = extractPostIdFromUrl(analytics?.href)

  if (analytics && analyticsId && !isQuotedContent(analytics.parentElement)) {
    return {
      id: analyticsId,
      href: analytics.href,
    }
  }

  for (const time of article.querySelectorAll('time')) {
    const permalink = time.closest<HTMLAnchorElement>('a[href]')

    if (!permalink || isQuotedContent(permalink.parentElement)) {
      continue
    }

    const postId = extractPostIdFromUrl(permalink.href)

    if (postId) {
      return {
        id: postId,
        href: permalink.href,
      }
    }
  }

  // Public post pages mark the timestamp permalink as current without a <time> element.
  if (currentPostId) {
    for (const link of article.querySelectorAll<HTMLAnchorElement>(
      'a[aria-current="page"][href*="/status/"]',
    )) {
      if (
        !isQuotedContent(link.parentElement)
        && extractPostIdFromUrl(link.href) === currentPostId
      ) {
        return {
          id: currentPostId,
          href: link.href,
        }
      }
    }
  }

  // Redesigned timelines render the date directly in an anchor ending in "-time".
  for (const link of article.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/status/"]',
  )) {
    const postId = extractPostIdFromUrl(link.href)

    if (
      postId
      && (link.id?.endsWith('-time')
        || /\/(?:photo|video)\/\d+$/.test(new URL(link.href).pathname))
      && !isQuotedContent(link.parentElement)
    ) {
      return {
        id: postId,
        href: link.href,
      }
    }
  }
}

/**
 * Extracts broadcast IDs from links embedded in a timeline article.
 *
 * @param article - Timeline article containing broadcast links.
 * @returns Valid broadcast IDs in link order.
 */
export function readArticleBroadcastIds(article: Element) {
  return filterFalsy(
    [
      ...article.querySelectorAll<HTMLAnchorElement>(
        'a[href*="/i/broadcasts/"]',
      ),
    ].map(link => extractBroadcastIdFromUrl(link.href)),
  )
}

/**
 * Read one article without mutating the page cache or its visibility order.
 *
 * @param article - Post element whose links and players should be inspected.
 * @param currentPostId - Post ID from the current route, when available.
 * @param getPost - Looks up a captured post by ID.
 * @param findPlaylist - Matches a blob player's poster to an observed master playlist.
 * @returns Related post IDs and any media recovered from the article.
 */
export function readArticleMedia(
  article: Element,
  currentPostId: string | undefined,
  getPost: (id: string) => MediaPost | undefined,
  findPlaylist: ReturnType<typeof observeVideoPlaylists>,
) {
  const postId = resolveArticlePostId(article, currentPostId)
  const ids = readArticleBroadcastIds(article).map(id => `broadcast-${id}`)

  if (postId) {
    ids.push(postId)
  }

  // Include quoted posts with explicit permalinks without assigning their
  // media to the outer post.
  const otherPostLinks: HTMLAnchorElement[] = []

  for (const link of article.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/status/"]',
  )) {
    const linkedId = extractPostIdFromUrl(link.href)

    if (linkedId && getPost(linkedId)) {
      ids.push(linkedId)
    }

    if (linkedId && linkedId !== postId) {
      otherPostLinks.push(link)
    }
  }

  if (!postId) {
    return {
      ids,
    }
  }

  const capturedMedia =
    getPost(postId)?.media.filter(item => !item.id.startsWith('dom-')) ?? []
  const [otherPostLink] = otherPostLinks
  const capturedVideos = capturedMedia.filter(
    item => item.kind !== MEDIA_KINDS.photo,
  )
  const players =
    otherPostLinks.length > 1
    || capturedVideos.some(item => item.unavailableReason !== undefined)
      ? []
      : [...article.querySelectorAll('video')]
  const domVideos = players.flatMap((video, index) => {
    if (isQuotedContent(video)) {
      return []
    }

    // Blob players can start independently. Only fill gaps left by post metadata.
    const playlist =
      !otherPostLink && (video.currentSrc || video.src)?.startsWith('blob:')
        ? findPlaylist(video.poster)
        : undefined

    if (
      capturedVideos.length
      && (!playlist
        || capturedVideos.some(
          item => normalizeMediaId(item.id) === playlist.id,
        ))
    ) {
      return []
    }

    const variants = normalizeVariants(
      [
        video.currentSrc,
        video.src,
        ...[...video.querySelectorAll('source')].map(source => source.src),
      ].map(url => ({
        url,
      })),
    )

    if (!variants.length && !playlist) {
      return []
    }

    const kind = playlist
      ? MEDIA_KINDS.video
      : variants.every(variant => isXGifPreview(variant.url, video.poster))
        ? MEDIA_KINDS.animatedGif
        : undefined

    // X can credit the original post inside a shared GIF's player.
    if (otherPostLink) {
      const player =
        video.closest('[data-testid="videoPlayer"]') ?? video.parentElement

      if (
        kind !== MEDIA_KINDS.animatedGif
        || player === article
        || !player?.contains(otherPostLink)
      ) {
        return []
      }
    }

    return [
      {
        id: playlist?.id ?? `dom-${index}`,
        imageUrl: video.poster,
        variants,
        hasHls: !!playlist,
        hlsUrl: playlist?.hlsUrl,
        kind,
      },
    ]
  })

  const photoLinks = capturedMedia.some(item => item.kind === MEDIA_KINDS.photo)
    ? []
    : [...article.querySelectorAll<HTMLAnchorElement>('a[href*="/photo/"]')]
  const domPhotos = photoLinks.flatMap((link, index) => {
    if (
      isQuotedContent(link.parentElement)
      || extractPostIdFromUrl(link.href) !== postId
    ) {
      return []
    }

    // The redesigned photo link overlays its adjacent image instead of wrapping it.
    const image =
      link.querySelector('img')
      ?? link.previousElementSibling?.querySelector<HTMLImageElement>(
        '[data-slot="xds-context-menu-trigger"] img',
      )

    if (!image) {
      return []
    }

    return [
      {
        id: `dom-photo-${index}`,
        position: Number(/\/photo\/(\d+)/.exec(link.href)?.[1]),
        kind: MEDIA_KINDS.photo,
        imageUrl: image.currentSrc || image.src,
        altText: image.alt,
      },
    ]
  })

  if (!domVideos.length && !domPhotos.length) {
    return {
      ids,
    }
  }

  // X numbers photo permalinks across the whole gallery, including videos.
  const media: ((typeof domVideos)[number] | (typeof domPhotos)[number])[] = [
    ...domVideos,
  ]

  for (const photo of domPhotos) {
    media.splice(
      photo.position > 0 ? photo.position - 1 : media.length,
      0,
      photo,
    )
  }

  const post = normalizePost({
    id: postId,
    text: article.querySelector('[data-testid="tweetText"]')?.textContent ?? '',
    media,
  })

  return {
    ids,
    post,
  }
}
