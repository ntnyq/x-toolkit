import { isString, safeParse } from '@ntnyq/utils'
import { isRecord } from '~/utils/isRecord'
import { extractVideoPosts } from '~/utils/video/posts'
import type { VideoPost } from '~/types/video'

/**
 * Public GraphQL result fields observed in X's initial and streamed page data.
 */
const PUBLIC_RESULTS = [
  'tweet_result_by_rest_id',
  'threaded_conversation_with_injections_v2',
  'user_result_by_screen_name',
]

/**
 * Decode only the serialized JSON strings in X's result records.
 * Never execute page scripts or traverse unrelated parts of the page state.
 */
export function extractEmbeddedPosts(script: string): VideoPost[] {
  if (script.length > 2_000_000 || !script.includes('video_info')) {
    return []
  }

  const posts: VideoPost[] = []
  const results = /result:\$R\[\d+\]=\{kind:0,value:("(?:[^"\\]|\\.)*")/g

  for (const [, literal] of script.matchAll(results)) {
    if (!literal || !literal.includes('video_info')) {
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

    if (isRecord(data)) {
      posts.push(...extractVideoPosts(PUBLIC_RESULTS.map(key => data[key])))
    }
  }

  return posts
}

/**
 * X removes its stream scripts during parsing, before the first debounced DOM scan.
 * Observe only the initial document on public post and profile routes.
 */
export function observeEmbeddedPosts(
  signal: AbortSignal,
  onPost: (post: VideoPost) => void,
) {
  if (document.readyState !== 'loading') {
    return
  }

  const path = location.pathname
  const profile = /^\/\w{1,30}\/?$/.test(path)
  const status =
    /^\/(?:\w{1,30}|i\/web)\/status(?:es)?\/\d+(?:\/(?:photo|video)\/\d+)?\/?$/.test(
      path,
    )

  if ((!profile && !status) || /^\/messages(?:\/|$)/i.test(path)) {
    return
  }

  const observer = new MutationObserver(records => {
    // Inserting a script and filling its text can produce two records in one batch.
    const scripts = new Set<HTMLScriptElement>()

    for (const { target, addedNodes } of records) {
      if (target instanceof HTMLScriptElement && !target.src) {
        scripts.add(target)
      }

      for (const node of addedNodes) {
        if (node instanceof HTMLScriptElement && !node.src) {
          scripts.add(node)
        }
      }
    }

    for (const script of scripts) {
      for (const post of extractEmbeddedPosts(script.textContent)) {
        onPost(post)
      }
    }
  })

  function stop() {
    observer.disconnect()
    signal.removeEventListener('abort', stop)
  }

  observer.observe(document, { childList: true, subtree: true })
  signal.addEventListener('abort', stop, { once: true })
  document.addEventListener('DOMContentLoaded', stop, { once: true, signal })
}
