import { isArray, isString, last, safeParse } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import { MAX_MEDIA_PER_POST } from '../../constants/video'
import { isRecord } from '../isRecord'
import { extractBroadcastIdFromUrl } from './identity'
import { mergeMedia, normalizeMediaItem } from './media'
import { isVideoMediaKind } from './variants'
import type { MediaItem } from '../../types/video'

/**
 * Reads a known path without recursing into unrelated data.
 *
 * @param value - Root of the captured payload.
 * @param keys - Property names in traversal order. An empty path selects the root.
 * @returns The raw field value, or undefined if the path is missing or crosses a non-record.
 */
export function readField(value: unknown, ...keys: string[]): unknown {
  for (const key of keys) {
    if (!isRecord(value)) {
      return
    }

    value = value[key]
  }

  return value
}

/**
 * Reads the screen name before author validation.
 *
 * @param user - User result from a post or its original media source.
 * @returns The core screen name, falling back to the legacy field when absent.
 */
export function readAuthor(user: unknown) {
  return (
    readField(user, 'core', 'screen_name')
    ?? readField(user, 'legacy', 'screen_name')
  )
}

/**
 * Handles both keyed legacy bindings and the list returned by GraphQL.
 *
 * @param card - Card details containing the binding values.
 * @param key - Binding name to look up.
 * @returns The nested string value when present, otherwise the raw binding or undefined.
 */
function readCardBinding(card: unknown, key: string) {
  const bindings = readField(card, 'binding_values')
  const binding = isArray(bindings)
    ? readField(
        bindings.find(item => readField(item, 'key') === key),
        'value',
      )
    : readField(bindings, key)

  return readField(binding, 'string_value') ?? binding
}

/**
 * Extracts broadcast links and media from X cards.
 *
 * @param card - Card details or a GraphQL wrapper containing them under `legacy`.
 * @returns A broadcast reference, raw Unified Card media entries, or an empty object for other cards.
 */
function readCard(card: unknown) {
  const details = readField(card, 'legacy') ?? card
  const name = readField(details, 'name')

  if (isString(name) && last(name.split(':')) === 'broadcast') {
    return {
      relatedBroadcastId: extractBroadcastIdFromUrl(
        readCardBinding(details, 'broadcast_url'),
      ),
    }
  }

  const cardJson = readCardBinding(details, 'unified_card')

  // Limit the nested JSON to 512,000 UTF-16 code units before parsing it.
  if (isString(cardJson) && cardJson.length <= 512_000) {
    const parsed = safeParse(cardJson)
    const entities = parsed.success
      ? readField(parsed.value, 'media_entities')
      : undefined

    if (isRecord(entities)) {
      return {
        items: Object.entries(entities)
          .slice(0, MAX_MEDIA_PER_POST)
          .map(([key, item]) =>
            isRecord(item) ? { media_key: key, ...item } : undefined,
          ),
      }
    }

    if (isArray(entities)) {
      return {
        items: entities,
      }
    }
  }

  return {}
}

/**
 * Converts X photo, player and article metadata to the shared capture shape.
 *
 * @param items - Candidate media entities from one source in the post.
 * @param isArticleMedia - Whether to read article `media_info` fields. Defaults to false.
 * @returns Valid items in source order, inspecting at most the per-post limit.
 */
function readMedia(items: unknown, isArticleMedia = false): MediaItem[] {
  if (!isArray(items)) {
    return []
  }

  const media: MediaItem[] = []

  for (const item of items.slice(0, MAX_MEDIA_PER_POST)) {
    if (!isRecord(item)) {
      continue
    }

    const info = item['media_info']
    const isArticleVideo =
      isArticleMedia && readField(info, '__typename') === 'ApiVideo'
    const kind = isArticleMedia
      ? isArticleVideo
        ? MEDIA_KINDS.video
        : MEDIA_KINDS.photo
      : item['type']

    if (kind !== MEDIA_KINDS.photo && !isVideoMediaKind(kind)) {
      continue
    }

    const videoInfo = isArticleVideo ? info : item['video_info']
    const variants = readField(videoInfo, 'variants')
    const imageInfo = isArticleVideo ? readField(info, 'preview_image') : info
    const availability = item['ext_media_availability']
    const reason = readField(availability, 'reason')
    const mediaItem = normalizeMediaItem(
      {
        id: item['id_str'] ?? item['media_key'] ?? item['media_id'],
        kind,
        variants,
        imageUrl:
          item['media_url_https'] ?? readField(imageInfo, 'original_img_url'),
        durationMs: readField(videoInfo, 'duration_millis'),
        originalSize: item['original_info'] ?? {
          width: readField(imageInfo, 'original_img_width'),
          height: readField(imageInfo, 'original_img_height'),
        },
        altText: item['ext_alt_text'] ?? readField(imageInfo, 'alt_text'),
        sourcePostId: item['source_status_id_str'],
        sourceAuthor: readAuthor(
          readField(
            item,
            'additional_media_info',
            'source_user',
            'user_results',
            'result',
          ),
        ),
        // An empty reason still marks the item as unavailable.
        unavailableReason:
          readField(availability, 'status') === 'Unavailable'
            ? isString(reason)
              ? reason
              : ''
            : undefined,
      },
      media.length + 1,
    )

    if (mediaItem) {
      media.push(mediaItem)
    }
  }

  return media
}

/**
 * Combines public, legacy, card and article media while preserving first-seen order.
 *
 * @param node - Post object containing public entities and any card or article.
 * @param legacy - Legacy post fields, or the post itself for an unwrapped response.
 * @returns Deduplicated media up to the per-post limit and any linked broadcast ID.
 */
export function readPostEntities(
  node: Record<string, unknown>,
  legacy: Record<string, unknown>,
) {
  const card = readCard(node['card'] ?? legacy['card'])
  const article = readField(node, 'article', 'article_results', 'result')

  return {
    relatedBroadcastId: card.relatedBroadcastId,
    media: mergeMedia(
      readMedia(node['media_entities2']),
      readMedia(readField(legacy, 'extended_entities', 'media')),
      readMedia(readField(legacy, 'entities', 'media')),
      readMedia(card.items),
      readMedia(
        [
          readField(article, 'cover_media')
            ?? readField(article, 'cover_media_results', 'result'),
        ],
        true,
      ),
      readMedia(readField(article, 'media_entities'), true),
    ),
  }
}
