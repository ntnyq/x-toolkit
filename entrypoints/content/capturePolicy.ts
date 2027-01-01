import { isNull } from '@ntnyq/utils'
import { matchesOperation } from '~/features/interaction-circle/utils/capture'
import { RELATIONSHIP_PATH } from '~/features/relationships/constants/sync'
import { extractBroadcastMediaKey } from '~/utils/replay/broadcast'
import { isXUrl } from '~/utils/video/identity'
import type { CircleSource } from '~/schemas/interaction-circle/model'

/**
 * Checks that a request targets an X/Twitter API endpoint outside direct messages.
 *
 * @param input - Absolute or page-relative request URL.
 * @param circle - Operation allowed by a dedicated collection tab.
 * @returns Whether the response is eligible for public media extraction.
 */
export function isCaptureUrl(input: string, circle?: CircleSource | 'profile') {
  try {
    const url = new URL(input, location.href)
    const path = decodeURIComponent(url.pathname)

    return (
      isXUrl(url.href)
      && (/^\/(?:i\/api|1\.1|2)\//.test(path)
        || (url.hostname === 'api.x.com'
          && (path === '/1.1/search/typeahead.json'
            || (circle && matchesOperation(path, circle))
            || RELATIONSHIP_PATH.test(path)
            || /^\/graphql\/[^/]+\/(?:BroadcastQuery|TweetDetail|HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|ListTimeline|UserTweets|UserTweetsAndReplies|SearchTimeline|Bookmarks|TweetResultByRestId|tweetMediaViewerQuery|UserByScreenName|UserOriginalsTimeline|UserRepliesTimeline|Viewer)$/.test(
              path,
            ))))
      && !/direct[_-]?messages|\/dm(?:\/|$)|\/graphql\/[^/]+\/dm/i.test(path)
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
export function shouldParseJson(input: string, contentType: string | null) {
  if (!isNull(contentType)) {
    return contentType.includes('json')
  }

  const url = new URL(input, location.href)

  return Boolean(extractBroadcastMediaKey(url.pathname))
}
