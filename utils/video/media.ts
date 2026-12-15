import { orderBy } from '@ntnyq/utils'
import {
  MAX_MEDIA_ID_LENGTH,
  MAX_MEDIA_PER_POST,
  MAX_VIDEO_VARIANTS,
} from '../../constants/video'
import { isRecord } from '../isRecord'
import { isPostId, normalizeMediaId } from './identity'
import { normalizeImageUrl } from './images'
import { isVideoMediaKind, normalizeVariants } from './variants'
import type { MediaAttribution, MediaItem, MediaPost } from '../../types/video'

/**
 * Retains only identifiers suitable for links and filename expansion.
 */
export function normalizeMediaAttribution(
  value: Record<string, unknown>,
): MediaAttribution {
  const { sourcePostId, sourceAuthor } = value

  return {
    ...(isPostId(sourcePostId) ? { sourcePostId } : {}),
    ...(typeof sourceAuthor === 'string' && /^\w{1,30}$/.test(sourceAuthor)
      ? { sourceAuthor }
      : {}),
  }
}

/**
 * Reject malformed dimensions and durations before formatting them.
 */
function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/**
 * Validates media independently at both the page and extension boundaries.
 */
export function normalizeMediaItem(
  value: unknown,
  index: number,
): MediaItem | undefined {
  if (!isRecord(value)) {
    return
  }

  const { kind, durationMs, originalSize, altText, unavailableReason } = value
  const imageUrl = normalizeImageUrl(value['imageUrl'])
  const isPhoto = kind === 'photo'
  const variants = isPhoto ? [] : normalizeVariants(value['variants'])
  const hasHls = !isPhoto && value['hasHls'] === true
  const isUnavailable = typeof unavailableReason === 'string'

  if (!isUnavailable && (isPhoto ? !imageUrl : !variants.length && !hasHls)) {
    return
  }

  const id =
    typeof value['id'] === 'string' && value['id']
      ? value['id'].slice(0, MAX_MEDIA_ID_LENGTH)
      : `auto-${index}`

  return {
    id,
    variants,
    hasHls,
    ...normalizeMediaAttribution(value),
    ...(isPhoto || isVideoMediaKind(kind) ? { kind } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(typeof altText === 'string' && altText
      ? { altText: altText.slice(0, 1000) }
      : {}),
    ...(isPositiveSafeInteger(durationMs) ? { durationMs } : {}),
    ...(isRecord(originalSize)
    && isPositiveSafeInteger(originalSize['width'])
    && isPositiveSafeInteger(originalSize['height'])
      ? {
          originalSize: {
            width: originalSize['width'],
            height: originalSize['height'],
          },
        }
      : {}),
    ...(isUnavailable
      ? { unavailableReason: unavailableReason.slice(0, 160) }
      : {}),
  }
}

/**
 * X may supply a prefixed media key in one response and a decimal ID in another.
 * DOM positions and generated IDs are local to one capture.
 */
function getStableMediaId(id: string) {
  if (!/^(?:dom|auto)-/.test(id)) {
    return normalizeMediaId(id) ?? id
  }
}

/**
 * Match incomplete captures by URL only when no conflicting X IDs exist.
 */
function isSameMedia(a: MediaItem, b: MediaItem) {
  const firstId = getStableMediaId(a.id)
  const secondId = getStableMediaId(b.id)

  if (firstId && secondId) {
    return firstId === secondId
  }

  if ((a.kind === 'photo') !== (b.kind === 'photo')) {
    return false
  }

  return (
    (a.imageUrl
      && b.imageUrl
      && a.imageUrl.split('?')[0] === b.imageUrl.split('?')[0])
    || a.variants.some(variant =>
      b.variants.some(item => item.url === variant.url),
    )
    || (!firstId
      && !secondId
      && a.id === b.id
      && (!a.variants.length || !b.variants.length)
      && a.kind !== 'photo')
  )
}

/**
 * Preserve first-seen positions and the best metadata across bounded sources.
 * Explicit unavailability survives partial responses that omit the restriction.
 */
export function mergeMedia(...sources: MediaItem[][]): MediaItem[] {
  const media: MediaItem[] = []

  for (const item of sources.flat()) {
    const index = media.findIndex(previous => isSameMedia(previous, item))
    const previous = media[index]

    if (!previous) {
      if (media.length < MAX_MEDIA_PER_POST) {
        media.push(item)
      }

      continue
    }

    const variantByUrl = new Map(
      previous.variants.map(variant => [variant.url, variant]),
    )

    for (const variant of item.variants) {
      if (
        !variantByUrl.has(variant.url)
        || variant.bitrate > (variantByUrl.get(variant.url)?.bitrate ?? 0)
      ) {
        variantByUrl.set(variant.url, variant)
      }
    }

    // Legacy entities may present the same video as a still photo.
    const shouldKeepVideo = item.kind === 'photo' && previous.kind !== 'photo'

    media[index] = {
      ...(shouldKeepVideo ? item : previous),
      ...(shouldKeepVideo ? previous : item),
      id: getStableMediaId(previous.id) ? previous.id : item.id,
      hasHls: previous.hasHls || item.hasHls,
      variants: orderBy(
        [...variantByUrl.values()],
        [variant => variant.width * variant.height, 'bitrate'],
        { directions: 'desc' },
      ).slice(0, MAX_VIDEO_VARIANTS),
    }
  }

  return media
}

/**
 * Combines successive observations of the same post without losing its replay or long text.
 */
export function mergePost(
  previous: MediaPost | undefined,
  post: MediaPost,
): MediaPost {
  if (!previous || previous.id !== post.id) {
    return post
  }

  return {
    ...previous,
    ...post,
    author: post.author ?? previous.author,
    createdAt: post.createdAt ?? previous.createdAt,
    text: previous.text.length > post.text.length ? previous.text : post.text,
    media: mergeMedia(previous.media, post.media),
  }
}
