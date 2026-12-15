import { safeParse } from '@ntnyq/utils'
import { MAX_MEDIA_PER_POST } from '../../constants/video'
import { isRecord } from '../isRecord'
import { extractBroadcastIdFromUrl } from './identity'
import { mergeMedia, normalizeMediaItem } from './media'
import { isVideoMediaKind } from './variants'
import type { MediaItem } from '../../types/video'

/**
 * Reads a known path without recursing into unrelated data.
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
 * Public and legacy user payloads store the screen name in different fields.
 */
export function readAuthor(user: unknown) {
  return (
    readField(user, 'core', 'screen_name')
    ?? readField(user, 'legacy', 'screen_name')
  )
}

/**
 * Handles both keyed legacy bindings and the list returned by GraphQL.
 */
function readCardBinding(card: unknown, key: string) {
  const bindings = readField(card, 'binding_values')
  const binding = Array.isArray(bindings)
    ? readField(
        bindings.find(item => readField(item, 'key') === key),
        'value',
      )
    : readField(bindings, key)

  return readField(binding, 'string_value') ?? binding
}

/**
 * Extracts a broadcast link or a bounded, serialized Unified Card.
 */
function readCard(card: unknown) {
  const details = readField(card, 'legacy') ?? card
  const name = readField(details, 'name')

  if (typeof name === 'string' && name.split(':').at(-1) === 'broadcast') {
    return {
      relatedBroadcastId: extractBroadcastIdFromUrl(
        readCardBinding(details, 'broadcast_url'),
      ),
    }
  }

  const cardJson = readCardBinding(details, 'unified_card')

  if (typeof cardJson === 'string' && cardJson.length <= 512_000) {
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

    if (Array.isArray(entities)) {
      return {
        items: entities,
      }
    }
  }

  return {}
}

/**
 * Converts X photo, player and article metadata to the shared capture shape.
 */
function readMedia(items: unknown, isArticleMedia = false): MediaItem[] {
  if (!Array.isArray(items)) {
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
        ? 'video'
        : 'photo'
      : item['type']

    if (kind !== 'photo' && !isVideoMediaKind(kind)) {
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
        unavailableReason:
          readField(availability, 'status') === 'Unavailable'
            ? typeof reason === 'string'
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
 * Each media source contributes independently. The limit is applied again
 * after merging so repeated renditions do not crowd out distinct items.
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
