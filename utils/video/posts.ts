import { isArray, isString } from '@ntnyq/utils'
import {
  MAX_MEDIA_PER_POST,
  MAX_POST_DATE_LENGTH,
  MAX_POST_TEXT_LENGTH,
  MAX_RESPONSE_NODES,
} from '../../constants/video'
import { isRecord } from '../isRecord'
import { readAuthor, readField, readPostEntities } from './entities'
import { isBroadcastId, isPostId } from './identity'
import { mergeMedia, mergePost, normalizeMediaItem } from './media'
import type { MediaItem, MediaPost } from '../../types/video'

/**
 * Validates a captured post, a broadcast card, or a standalone replay entry.
 *
 * @param value - Untrusted post payload with an identifier and media array.
 * @returns The normalized post with up to 16 media entries, or undefined if it has no valid media or broadcast link.
 */
export function normalizePost(value: unknown): MediaPost | undefined {
  if (!isRecord(value) || !isArray(value['media'])) {
    return
  }

  const id = value['id']
  const broadcastId = value['broadcastId']
  const relatedBroadcastId = value['relatedBroadcastId']
  const text = isString(value['text'])
    ? value['text'].slice(0, MAX_POST_TEXT_LENGTH)
    : ''

  if (isBroadcastId(broadcastId) && id === `broadcast-${broadcastId}`) {
    return {
      ...normalizePostMetadata(value),
      id,
      text,
      broadcastId,
      media: [],
    }
  }

  if (!isPostId(id)) {
    return
  }

  const media: MediaItem[] = []

  for (const item of value['media'].slice(0, MAX_MEDIA_PER_POST)) {
    const mediaItem = normalizeMediaItem(item, media.length + 1)

    if (mediaItem) {
      media.push(mediaItem)
    }
  }

  if (!media.length && !isBroadcastId(relatedBroadcastId)) {
    return
  }

  return {
    ...normalizePostMetadata(value),
    id,
    text,
    media: mergeMedia(media),
    ...(isBroadcastId(relatedBroadcastId) ? { relatedBroadcastId } : {}),
  }
}

/**
 * Validates optional author and creation-time metadata for posts and requests.
 *
 * @param value - Object containing candidate author and createdAt fields.
 * @returns Valid metadata only, with creation time converted to ISO 8601.
 */
export function normalizePostMetadata(value: Record<string, unknown>): {
  /**
   * Validated author screen name without the @ prefix.
   */
  author?: string
  /**
   * Validated post creation time normalized to ISO 8601.
   */
  createdAt?: string
} {
  const author = value['author']
  const createdAt = value['createdAt']

  return {
    ...(isString(author) && /^\w{1,30}$/.test(author) ? { author } : {}),
    ...(isString(createdAt)
    && createdAt.length <= MAX_POST_DATE_LENGTH
    && Number.isFinite(Date.parse(createdAt))
      ? { createdAt: new Date(createdAt).toISOString() }
      : {}),
  }
}

/**
 * Traverses a response payload while bounding work and avoiding cyclic objects.
 * Quoted and retweeted media remain attached to their own string post identifiers.
 *
 * @param payload - Parsed response body that may contain nested posts.
 * @returns Deduplicated posts with media or broadcast links and any available author and date metadata.
 */
export function extractMediaPosts(payload: unknown): MediaPost[] {
  const postById = new Map<string, MediaPost>()
  const pending = [payload]
  const visited = new WeakSet<object>()
  const legacyCopies = new WeakSet<object>()
  let remainingNodes = MAX_RESPONSE_NODES

  while (pending.length && remainingNodes-- > 0) {
    const node = pending.pop()

    if (!node || typeof node !== 'object' || visited.has(node)) {
      continue
    }

    visited.add(node)

    if (isRecord(node) && !legacyCopies.has(node)) {
      const legacy = isRecord(node['legacy']) ? node['legacy'] : node
      const id = legacy['id_str'] ?? node['rest_id']

      if (isPostId(id)) {
        const { media, relatedBroadcastId } = readPostEntities(node, legacy)
        const createdAtMs = readField(node, 'details', 'created_at_ms')
        const date =
          typeof createdAtMs === 'number' ? new Date(createdAtMs) : undefined
        const noteText = readField(
          node,
          'note_tweet',
          'note_tweet_results',
          'result',
          'text',
        )
        const text =
          typeof noteText === 'string' && noteText.trim()
            ? noteText
            : (readField(node, 'details', 'full_text')
              ?? legacy['full_text']
              ?? legacy['text'])

        if (media.length || relatedBroadcastId) {
          const post: MediaPost = {
            author: undefined,
            createdAt: undefined,
            ...normalizePostMetadata({
              author: readAuthor(
                readField(node, 'core', 'user_results', 'result'),
              ),
              createdAt:
                date && Number.isFinite(date.getTime())
                  ? date.toISOString()
                  : legacy['created_at'],
            }),
            id,
            text: isString(text) ? text.slice(0, MAX_POST_TEXT_LENGTH) : '',
            media,
            ...(relatedBroadcastId ? { relatedBroadcastId } : {}),
          }

          if (legacy !== node) {
            legacyCopies.add(legacy)
          }

          postById.set(id, mergePost(postById.get(id), post))
        }
      }
    }

    for (const child of Object.values(node)) {
      if (child && typeof child === 'object') {
        pending.push(child)
      }
    }
  }

  return [...postById.values()]
}
