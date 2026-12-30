import { isNumber, isString } from '@ntnyq/utils'
import * as v from 'valibot'
import { REPLAY_RESOURCES } from '~/constants/replay'
import { BroadcastPostSchema } from '~/schemas/media/post'
import { BroadcastReplaySchema } from '~/schemas/replay/broadcast'
import { MAX_CACHED_POSTS } from '../../constants/video'
import { isRecord } from '../isRecord'
import { isBroadcastId, isXUrl } from '../video/identity'
import { normalizeReplayUrl } from './url'

/**
 * A replay assembled from captured broadcast metadata and its playback source.
 */
export type BroadcastReplay = v.InferOutput<typeof BroadcastReplaySchema>

/**
 * Checks whether X reports that a broadcast has finished.
 *
 * @param state - State from X's broadcast metadata.
 * @returns Whether the state allows a replay.
 */
export function isFinishedBroadcast(state: unknown): boolean {
  return (
    isString(state)
    && ['ended', 'timedout', 'canceled'].includes(state.toLowerCase())
  )
}

/**
 * Identifies a live stream status request by its path.
 *
 * @param pathname - Pathname from an observed X API request.
 * @returns The request's media key, or undefined for another endpoint.
 */
export function extractBroadcastMediaKey(pathname: string): string | undefined {
  return /\/live_video_stream\/status\/(\d{1,3}_\d{1,25})(?:\.json)?$/.exec(
    pathname,
  )?.[1]
}

/**
 * Validates a captured replay before it crosses an extension message boundary.
 *
 * @param value - Untrusted replay payload containing a post and playlist URL.
 * @returns The normalized replay, or undefined when either part is invalid.
 */
export function normalizeBroadcastReplay(
  value: unknown,
): BroadcastReplay | undefined {
  const result = v.safeParse(BroadcastReplaySchema, value)

  return result.success ? result.output : undefined
}

/**
 * Refreshes a cache entry and evicts the oldest entry when the cache is full.
 *
 * @template T - Type of the values stored in the cache.
 * @param cache - Insertion-ordered cache to update.
 * @param key - Identifier of the entry to update or insert.
 * @param value - Latest value for the entry.
 */
function upsertCacheEntry<T>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key)
  cache.set(key, value)

  const oldest = cache.keys().next().value

  if (cache.size > MAX_CACHED_POSTS && oldest) {
    cache.delete(oldest)
  }
}

/**
 * Pairs passively observed broadcast metadata and playlist responses by media key in either arrival order.
 *
 * @param publish - Callback that receives validated replays with both parts available.
 * @returns Methods for observing responses and publishing cached replays again.
 */
export function createBroadcastCapture(
  publish: (replay: BroadcastReplay) => void,
) {
  const broadcastById = new Map<
    string,
    { mediaKey: string; post: BroadcastReplay['post'] }
  >()
  const playlistByMediaKey = new Map<string, string>()

  /**
   * Publishes a cached broadcast once a matching playback source is available.
   *
   * @param broadcast - Cached entry for a finished broadcast.
   * @param broadcast.mediaKey - Key shared with the playback response.
   * @param broadcast.post - Validated post to publish with the playlist.
   */
  function publishReplay(broadcast: {
    mediaKey: string
    post: BroadcastReplay['post']
  }) {
    const playlist = playlistByMediaKey.get(broadcast.mediaKey)

    if (playlist) {
      publish({ post: broadcast.post, playlist })
    }
  }

  /**
   * Caches finished broadcasts that X explicitly makes available for replay.
   *
   * @param value - Broadcast metadata from a GraphQL or legacy response.
   * @param fallbackId - Key in the legacy broadcasts map when the entry omits its ID.
   */
  function recordBroadcast(value: unknown, fallbackId?: string) {
    if (!isRecord(value)) {
      return
    }

    const broadcastId = value['broadcast_id'] ?? value['id'] ?? fallbackId
    const mediaKey = value['media_key']
    const state = value['state']

    if (
      !isBroadcastId(broadcastId)
      || !isString(mediaKey)
      || !/^\d{1,3}_\d{1,25}$/.test(mediaKey)
      || !isFinishedBroadcast(state)
      || value['available_for_replay'] !== true
    ) {
      return
    }

    const userResults = value['user_results']
    const user = isRecord(userResults) ? userResults['result'] : undefined
    const core = isRecord(user) ? user['core'] : undefined
    const startTimeMs = value['start_time']
    const post = v.safeParse(BroadcastPostSchema, {
      id: `broadcast-${broadcastId}`,
      broadcastId,
      media: [],
      text: value['status'],
      author: isRecord(core) ? core['screen_name'] : value['username'],
      // The maximum Date timestamp is 100 million days after the epoch, in milliseconds.
      createdAt:
        isNumber(startTimeMs) && startTimeMs > 0 && startTimeMs <= 8.64e15
          ? new Date(startTimeMs).toISOString()
          : undefined,
    })

    if (post.success) {
      const broadcast = { mediaKey, post: post.output }

      upsertCacheEntry(broadcastById, broadcastId, broadcast)
      publishReplay(broadcast)
    }
  }

  /**
   * Matches a captured response to a broadcast or playback endpoint.
   *
   * @param url - Observed X request URL.
   * @param payload - Parsed response body containing metadata or a playback source.
   */
  function handleResponse(url: string, payload: unknown) {
    if (!isXUrl(url) || !isRecord(payload)) {
      return
    }

    const { pathname } = new URL(url)
    const mediaKey = extractBroadcastMediaKey(pathname)

    if (mediaKey) {
      const source = payload['source']

      if (!isRecord(source) || source['streamType'] === 'live') {
        return
      }

      const playlist =
        normalizeReplayUrl(
          source['noRedirectPlaybackUrl'],
          REPLAY_RESOURCES.playlist,
        ) ?? normalizeReplayUrl(source['location'], REPLAY_RESOURCES.playlist)

      if (playlist) {
        upsertCacheEntry(playlistByMediaKey, mediaKey, playlist)

        for (const broadcast of broadcastById.values()) {
          if (broadcast.mediaKey === mediaKey) {
            publishReplay(broadcast)
          }
        }
      }

      return
    }

    if (/\/graphql\/[^/]+\/BroadcastQuery$/.test(pathname)) {
      const data = payload['data']

      if (isRecord(data)) {
        recordBroadcast(data['broadcast_by_rest_id'] ?? data['broadcast'])
      }
    } else if (/\/broadcasts\/show(?:\.json)?$/.test(pathname)) {
      const items = payload['broadcasts']

      if (isRecord(items)) {
        for (const [id, item] of Object.entries(items).slice(
          0,
          MAX_CACHED_POSTS,
        )) {
          recordBroadcast(item, id)
        }
      }
    }
  }

  /**
   * Resends complete replay pairs when the content script requests cached media.
   */
  function republishCachedReplays() {
    for (const broadcast of broadcastById.values()) {
      publishReplay(broadcast)
    }
  }

  return {
    handleResponse,
    republishCachedReplays,
  }
}
