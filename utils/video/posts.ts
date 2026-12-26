import { isNumber, isString, isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { MediaPostSchema, PostMetadataSchema } from '~/schemas/media/post'
import { omitUndefined } from '~/schemas/shared/object'
import { MAX_POST_TEXT_LENGTH, MAX_RESPONSE_NODES } from '../../constants/video'
import { isRecord } from '../isRecord'
import { readAuthor, readField, readPostEntities } from './entities'
import { isPostId } from './identity'
import { mergePost } from './media'
import type { MediaPost } from '../../types/video'

/**
 * Validates a captured post, a broadcast card, or a standalone replay entry.
 *
 * @param value - Untrusted post payload with an identifier and media array.
 * @returns The normalized post with up to 16 media entries, or undefined if it has no valid media or broadcast link.
 */
export function normalizePost(value: unknown): MediaPost | undefined {
  const result = v.safeParse(MediaPostSchema, value)

  return result.success ? result.output : undefined
}

/**
 * Validates optional author and creation-time metadata for posts and requests.
 *
 * @param value - Object containing candidate author and createdAt fields.
 * @returns Valid metadata only, with creation time converted to ISO 8601.
 */
export function normalizePostMetadata(value: Record<string, unknown>) {
  return omitUndefined(v.parse(PostMetadataSchema, value))
}

/**
 * Traverses a response payload while bounding work and avoiding cyclic objects.
 * Quoted and retweeted media remain attached to their own string post identifiers.
 *
 * @param payload - Parsed response body that may contain nested posts.
 * @param onTweet - Optional consumer of public timeline results, including text-only posts.
 * @returns Deduplicated posts with media or broadcast links and any available author and date metadata.
 */
export function extractMediaPosts(
  payload: unknown,
  onTweet?: (tweet: Record<string, unknown>) => void,
): MediaPost[] {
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

    // Streamed article details can omit the tweet ID inside the result.
    if (
      isRecord(node)
      && isPostId(node['rest_id'])
      && isRecord(node['result'])
      && node['result']['__typename'] === 'Tweet'
      && isUndefined(node['result']['rest_id'])
      && isRecord(node['result']['article'])
    ) {
      pending.push({ ...node['result'], rest_id: node['rest_id'] })
    }

    if (isRecord(node) && !legacyCopies.has(node)) {
      const legacy = isRecord(node['legacy']) ? node['legacy'] : node
      const id = legacy['id_str'] ?? node['rest_id']

      if (isPostId(id)) {
        if (
          (legacy !== node
            && (node['__typename'] === 'Tweet'
              || legacy['full_text'] !== undefined))
          || isRecord(node['note_tweet'])
          || isString(readField(node, 'details', 'full_text'))
        ) {
          onTweet?.(node)
        }

        const { media, relatedBroadcastId } = readPostEntities(node, legacy)
        const createdAtMs = readField(node, 'details', 'created_at_ms')
        const date = isNumber(createdAtMs) ? new Date(createdAtMs) : undefined
        const noteText = readField(
          node,
          'note_tweet',
          'note_tweet_results',
          'result',
          'text',
        )
        const text =
          isString(noteText) && noteText.trim()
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
