import { isString, safeParse } from '@ntnyq/utils'
import { BOOKMARK_FRAGMENT } from '~/features/bookmarks/constants'
import { isBookmarkPath } from '~/features/bookmarks/utils/routes'
import { findCircleSource } from '~/features/interaction-circle/utils/route'
import { isRecord } from '~/utils/isRecord'
import { extractMediaPosts } from '~/utils/video/posts'
import type { MediaPost } from '~/types/video'

/**
 * Public GraphQL result fields observed in X's initial and streamed page data.
 */
export const PUBLIC_RESULT_KEYS = [
  'tweet_result_by_rest_id',
  'threaded_conversation_with_injections_v2',
  'user_result_by_screen_name',
]

/**
 * Skip scripts unrelated to post media before decoding nested JSON.
 */
const RE_MEDIA_FIELD =
  /video_info|ApiVideo|media_url_https|original_img_url|unified_card|ext_media_availability/

/**
 * Serialized result string in an embedded response.
 */
const RE_EMBEDDED_RESULT =
  /result:\$R\[\d+\]=\{kind:0,value:("(?:[^"\\]|\\.)*")/g

/**
 * Decode X's JSON result batches and legacy serialized result strings.
 * Never execute page scripts or traverse unrelated parts of the page state.
 *
 * @param script - Text of an inline script containing streamed results.
 * @param onProfile - Receives decoded data for profile extraction.
 * @param onTweet - Receives public posts during the media traversal.
 * @param includeMedia - Skip media traversal for timeline-only observers.
 */
export function extractEmbeddedPosts(
  script: string,
  onProfile?: (payload: unknown) => void,
  onTweet?: (tweet: Record<string, unknown>) => void,
  includeMedia = true,
): MediaPost[] {
  if (
    script.length > 2_000_000
    || (!onProfile && !onTweet && !RE_MEDIA_FIELD.test(script))
  ) {
    return []
  }

  const posts: MediaPost[] = []

  function accept(data: unknown) {
    if (!isRecord(data)) {
      return
    }

    onProfile?.({ data })

    if (includeMedia) {
      posts.push(
        ...extractMediaPosts(
          PUBLIC_RESULT_KEYS.map(key => data[key]),
          onTweet,
        ),
      )
    }
  }

  // X also streams JSON arrays. Only successful result records carry
  // public GraphQL data. A partial script is retried on the next mutation.
  if (script.trimStart().startsWith('[')) {
    const batch = safeParse(script)

    if (batch.success && Array.isArray(batch.value)) {
      for (const item of batch.value) {
        const result = isRecord(item) && item['kind'] === 1 && item['result']
        const value =
          isRecord(result) && result['kind'] === 0 && result['value']
        const data = isRecord(value) && value['data']

        if (
          isRecord(data)
          && ('viewer' in data
            || 'viewer_v2' in data
            || PUBLIC_RESULT_KEYS.some(key => key in data))
        ) {
          accept(data)
        }
      }

      return posts
    }
  }

  for (const [, literal] of script.matchAll(RE_EMBEDDED_RESULT)) {
    if (!literal || (!onProfile && !onTweet && !RE_MEDIA_FIELD.test(literal))) {
      continue
    }

    const decoded = safeParse(literal)

    if (!decoded.success || !isString(decoded.value)) {
      continue
    }

    const response = safeParse(decoded.value)
    const data =
      response.success && isRecord(response.value)
        ? response.value['data']
        : undefined

    accept(data)
  }

  return posts
}

/**
 * X removes its stream scripts during parsing, before the first debounced DOM scan.
 * Observe only the initial document on eligible post, profile and collection routes.
 *
 * @param options - Observer lifetime and handlers for streamed data.
 * @param options.signal - Stops observation when the content script is disposed.
 * @param options.onPost - Receives each extracted media post.
 * @param options.onTweet - Shared public post consumer.
 * @param options.onProfile - Receives decoded data for profile extraction.
 */
export function observeEmbeddedPosts({
  signal,
  onPost,
  onProfile,
  onTweet,
}: {
  signal: AbortSignal
  onPost?: (post: MediaPost) => void
  onProfile?: (payload: unknown) => void
  onTweet?: (tweet: Record<string, unknown>) => void
}) {
  if (document.readyState !== 'loading') {
    return
  }

  const path = location.pathname
  const isProfilePage = /^\/\w{1,30}(?:\/(?:media|with_replies))?\/?$/.test(
    path,
  )
  const isPostPage =
    /^\/(?:\w{1,30}|i\/web)\/status(?:es)?\/\d+(?:\/(?:photo|video)\/\d+)?\/?$/.test(
      path,
    )

  const circle = findCircleSource(location.hash)
  const isCirclePage =
    (circle === 'mentions' && path === '/notifications/mentions')
    || (circle === 'reposts' && /^\/\w{1,30}\/reposts$/.test(path))

  const isBookmarkPage =
    isBookmarkPath(path) && location.hash?.startsWith(BOOKMARK_FRAGMENT)

  if (
    (!isProfilePage && !isPostPage && !isBookmarkPage && !isCirclePage)
    || /^\/messages(?:\/|$)/i.test(path)
  ) {
    return
  }

  const observer = new MutationObserver(records => {
    // Inserting a script and filling its text can produce two records in one batch.
    const scripts = new Set<HTMLScriptElement>()

    for (const { type, target, addedNodes } of records) {
      // Streaming HTML can extend the existing text node after a partial result.
      const script = type === 'characterData' ? target.parentElement : target

      if (script instanceof HTMLScriptElement && !script.src) {
        scripts.add(script)
      }

      for (const node of addedNodes) {
        if (node instanceof HTMLScriptElement && !node.src) {
          scripts.add(node)
        }
      }
    }

    for (const script of scripts) {
      for (const post of extractEmbeddedPosts(
        script.textContent,
        onProfile,
        onTweet,
        !!onPost,
      )) {
        onPost?.(post)
      }
    }
  })

  function stop() {
    observer.disconnect()
    signal.removeEventListener('abort', stop)
  }

  observer.observe(document, {
    childList: true,
    characterData: true,
    subtree: true,
  })
  signal.addEventListener('abort', stop, { once: true })
  document.addEventListener('DOMContentLoaded', stop, { once: true, signal })
}
