import { MEDIA_KINDS } from '~/constants/media'
import { buildThread, indexReplies } from '~/features/reader/utils/posts'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import {
  findPostBody,
  isPostTruncated,
  isQuotedContent,
  POST_BODY_SELECTOR,
  resolveArticlePermalink,
} from './articleMedia'
import { readText } from './reader'
import type { ReaderPost } from '~/features/reader'
import type { MediaItem } from '~/types/video'

/**
 * Embedded cards can use either generation of the timeline markup.
 */
const QUOTE_SELECTOR =
  '[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"],[role="link"]:has([data-testid="User-Name"])'

/**
 * Pair the classic action IDs with the icons in X's newer engagement toolbar.
 * Keep this order aligned with the labels in the exported footer.
 */
const ENGAGEMENT_ACTIONS = [
  ['reply', 'reply'],
  ['retweet', 'repost'],
  ['like', 'heart'],
] as const

/**
 * Match the display name and handle by profile URL. The avatar, affiliation
 * badge and mentions can all be links in the same article.
 * @param links - Profile links outside the body and nested cards.
 * @returns A matched profile when the author has separate name and handle links.
 */
function findProfile(links: Element[]) {
  for (const link of links) {
    const href = link.getAttribute('href')
    const author = href?.match(/^\/(\w{1,15})$/)?.[1]

    if (
      !author
      || link.textContent?.trim().toLowerCase() !== `@${author.toLowerCase()}`
    ) {
      continue
    }

    const name = links.find(
      node =>
        node !== link
        && node.getAttribute('href') === href
        && !node.querySelector('img[src*="/profile_images/"]')
        && readText(node).trim(),
    )

    return {
      author,
      name: name && readText(name).trim(),
    }
  }
}

/**
 * Preserve X's localized timestamp when the permalink has no machine-readable date.
 * @param timestamp - Captured ISO date or classic time element value.
 * @param link - Timestamp anchor belonging to this exact post.
 * @returns Text ready for the card footer.
 */
function formatPostDate(
  timestamp: string | null | undefined,
  link: Element | undefined,
) {
  if (timestamp) {
    const date = new Date(timestamp)

    if (Number.isFinite(date.getTime())) {
      return date.toLocaleString()
    }
  }

  return link?.textContent?.trim() || undefined
}

/**
 * Read the author's avatar inside its own post or quote. X also marks profile
 * links with role="link", so the generic quote filter can discard the avatar.
 * @param root - Article or embedded quote being captured.
 * @returns The first supported profile image in the author container.
 */
function findAvatar(root: Element | undefined) {
  const containers = root?.querySelectorAll<HTMLElement>(
    '.x-avatar, [data-testid^="UserAvatar-Container-"], a[role="link"][href^="/"] > img[src^="https://pbs.twimg.com/profile_images/"]',
  )

  for (const container of containers ?? []) {
    const quote = container.closest(QUOTE_SELECTOR)

    if (quote && quote !== root && root?.contains(quote)) {
      continue
    }

    for (const node of [
      container,
      ...container.querySelectorAll<HTMLElement | SVGElement>(
        'img, image, [style]',
      ),
    ]) {
      const url =
        node.getAttribute('src')
        || node.getAttribute('href')
        || node.getAttribute('xlink:href')
        || node.style.backgroundImage?.match(
          /^url\(["']?([^"')]+)["']?\)$/,
        )?.[1]

      if (url?.startsWith('https://pbs.twimg.com/profile_images/')) {
        return url
      }
    }
  }
}

/**
 * Read a single level of visible content, keeping quote fields out of its parent.
 * @param root - Matching article or quote when still present.
 * @param post - Captured reader metadata if available.
 * @param media - Existing media associated with this post.
 * @param quoted - Restrict selectors to the quoted frame.
 * @returns Plain content detached from the timeline DOM.
 */
function readContent(
  root: Element | undefined,
  post: ReaderPost | undefined,
  media: MediaItem[],
  quoted = false,
) {
  const find = (selector: string) =>
    [...(root?.querySelectorAll(selector) ?? [])].filter(node =>
      quoted ? node.closest(QUOTE_SELECTOR) === root : !isQuotedContent(node),
    )
  const body =
    root
    && (quoted
      ? find(`${POST_BODY_SELECTOR}, div[lang][dir].whitespace-pre-wrap`)[0]
      : findPostBody(root))
  const partial =
    !!root
    && (quoted
      ? !!find('[data-testid="tweet-text-show-more-link"]')[0]
      : isPostTruncated(root))
  const visible = body ? readText(body) : ''
  const useVisible =
    !!visible && (!post?.text || post.partial || (!partial && !post.note))
  const header = find('[data-testid="User-Name"],[data-testid="UserName"]')[0]
  const identity =
    header?.querySelector('a span')
    ?? (quoted ? find('div[dir="auto"].text-body.font-semibold')[0] : undefined)
  // Embedded frames may link only to the post, without separate profile links.
  const quoteAuthor = quoted
    ? find('a[href*="/status/"]')
        .find(link => !body?.contains(link))
        ?.getAttribute('href')
        ?.match(
          /^(?:https:\/\/(?:www\.)?x\.com)?\/(\w{1,15})\/status\/\d+(?:[?#]|$)/i,
        )?.[1]
    : undefined
  const handle = [...(header?.querySelectorAll('span') ?? [])]
    .map(node => node.textContent?.trim())
    .find(value => /^@\w{1,15}$/.test(value ?? ''))
    ?.slice(1)
  const profile = findProfile(
    find('a[href^="/"]').filter(link => !body?.contains(link)),
  )
  const timestamp =
    post
    && find(
      'a[aria-current="page"][href*="/status/"], a[id$="-time"][href*="/status/"]',
    ).find(
      link =>
        !body?.contains(link)
        && extractPostIdFromUrl(
          new URL(link.getAttribute('href')!, location.href).href,
        ) === post.id
        && !!link.textContent?.trim(),
    )
  const avatar =
    findAvatar(root)
    || find(
      'img[src^="https://pbs.twimg.com/profile_images/"]',
    )[0]?.getAttribute('src')
  const images = find(
    'img[src^="https://pbs.twimg.com/media/"],img[src*="_video_thumb/"],img[src*="/tweet_video_thumb/"],video[poster]',
  ).map(node => ({
    url: node.getAttribute('poster') || node.getAttribute('src') || '',
    kind:
      node.getAttribute('src')?.includes('/tweet_video_thumb/')
      || node.getAttribute('poster')?.includes('/tweet_video_thumb/')
        ? MEDIA_KINDS.animatedGif
        : node.matches('video')
            || node.getAttribute('src')?.includes('_video_thumb/')
          ? MEDIA_KINDS.video
          : MEDIA_KINDS.photo,
  }))
  const stats = ENGAGEMENT_ACTIONS.map(([key, icon]) => {
    const counter =
      find(`[data-testid="${key}"],[data-testid="un${key}"]`)[0]
      ?? find(
        `[role="group"] button use[href="#icon-${icon}"],[role="group"] button use[href="#icon-${icon}-fill"]`,
      )[0]?.closest('button')
    // X often suppresses a visible zero while retaining it in the accessible count.
    const value =
      counter?.textContent?.trim()
      || counter?.getAttribute('aria-label')?.match(/^0(?=\D|$)/)?.[0]

    return value && /^\p{N}[\p{N}\p{L}.,\s]{0,14}$/u.test(value)
      ? value
      : undefined
  })

  // X appends the quote permalink to full_text even for a quote with no comment.
  let text = useVisible ? visible : (post?.text ?? '')

  if (
    !useVisible
    && post?.quote
    && post.quoteUrl
    && text.trimEnd().endsWith(post.quoteUrl)
  ) {
    const prefix = text.trimEnd().slice(0, -post.quoteUrl.length)

    if (!prefix || /\s$/.test(prefix)) {
      text = prefix.trimEnd()
    }
  }

  return {
    name: post?.name || (identity && readText(identity)) || profile?.name,
    author:
      post?.author
      || handle
      || profile?.author
      || (quoteAuthor === 'i' ? undefined : quoteAuthor),
    avatar: avatar || post?.avatar,
    dateLabel: formatPostDate(
      post?.date || find('time')[0]?.getAttribute('datetime'),
      timestamp,
    ),
    text,
    tags: useVisible ? [] : (post?.tags ?? []),
    partial: useVisible ? partial : (post?.partial ?? partial),
    stats,
    media: media.length
      ? media.map((item, i) => ({
          kind: item.kind ?? MEDIA_KINDS.video,
          url: item.imageUrl || images[i]?.url || '',
        }))
      : images,
  }
}

/**
 * Snapshot public fields before X can recycle the selected article. Only verified
 * descendants of the selection can introduce alternative paths.
 * @param article - Revalidated menu owner.
 * @param id - Canonical post identifier.
 * @param cache - Existing page-local reader data.
 * @param findMedia - Lookup for captured media without playback URLs in the result.
 * @returns Snapshot with selectable branches through the original post.
 */
export function createCardSource(
  article: Element,
  id: string,
  cache = new Map<string, ReaderPost>(),
  findMedia: (id: string) => MediaItem[] = () => [],
) {
  const posts = new Map(cache)
  const current = posts.get(id) ?? {
    id,
    text: '',
    tags: [],
    partial: false,
    note: false,
  }

  posts.set(id, current)
  const replies = indexReplies(posts)
  const leaves: ReaderPost[] = []
  const pending = [current]
  const seen = new Set<string>()

  while (pending.length) {
    const post = pending.pop()!

    seen.add(post.id)
    const children = replies.get(post.id)?.filter(child => !seen.has(child.id))

    if (children?.length) {
      pending.push(...children.reverse())
    } else {
      leaves.push(post)
    }
  }

  const articles = new Map<string, Element>()

  for (const node of document.querySelectorAll('article')) {
    const link = resolveArticlePermalink(
      node,
      extractPostIdFromUrl(location.href),
    )

    if (link && !isQuotedContent(node)) {
      articles.set(link.id, node)
    }
  }

  articles.set(id, article)

  function snapshot(post: ReaderPost) {
    const root = articles.get(post.id)
    const quote = root?.querySelector(QUOTE_SELECTOR) ?? undefined
    const content = readContent(root, post, findMedia(post.id))
    const href =
      root
      && resolveArticlePermalink(root, extractPostIdFromUrl(location.href))
        ?.href
    const handle = href && /^\/(\w+)\/status/.exec(new URL(href).pathname)?.[1]

    return {
      ...content,
      id: post.id,
      author: content.author || (handle === 'i' ? undefined : handle),
      quote:
        post.quote || quote
          ? readContent(
              quote,
              post.quote ? posts.get(post.quote) : undefined,
              post.quote ? findMedia(post.quote) : [],
              true,
            )
          : undefined,
    }
  }

  const snapshots = new Map<string, ReturnType<typeof snapshot>>()
  const paths = leaves.map(leaf =>
    buildThread(leaf, posts, replies).map(({ post }) => {
      if (!snapshots.has(post.id)) {
        snapshots.set(post.id, snapshot(post))
      }

      return snapshots.get(post.id)!
    }),
  )

  return {
    current: snapshots.get(id)!,
    paths,
  }
}

/**
 * The dialog owns this selection until dismissal.
 */
export type CardSource = ReturnType<typeof createCardSource>
