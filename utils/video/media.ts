import { orderBy } from '@ntnyq/utils'
import * as v from 'valibot'
import { CapturedMediaItemSchema } from '~/schemas/media/item'
import { HlsVideoUrlSchema } from '~/schemas/shared/media'
import {
  MAX_MEDIA_ID_LENGTH,
  MAX_MEDIA_PER_POST,
  MAX_MEDIA_URL_LENGTH,
  MAX_VIDEO_VARIANTS,
} from '../../constants/video'
import { isRecord } from '../isRecord'
import { normalizeMediaId } from './identity'
import type { MediaItem, MediaPost } from '../../types/video'

/**
 * Keep the first usable master or media playlist from the latest capture.
 */
function readVideoPlaylist(variants: unknown) {
  if (Array.isArray(variants)) {
    for (const variant of variants.slice(0, MAX_VIDEO_VARIANTS)) {
      const url = isRecord(variant) ? variant['url'] : undefined

      // Normalized popup snapshots contain only MP4 variants.
      if (
        typeof url !== 'string'
        || url.length > MAX_MEDIA_URL_LENGTH
        || !/\.m3u8(?:[?#]|$)/i.test(url)
      ) {
        continue
      }

      const parsed = v.safeParse(HlsVideoUrlSchema, url)

      if (parsed.success) {
        return parsed.output
      }
    }
  }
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

  const { id, kind, altText, unavailableReason } = value
  const isPhoto = kind === 'photo'
  const playlist =
    !isPhoto && !value['hlsUrl']
      ? readVideoPlaylist(value['variants'])
      : undefined
  const result = v.safeParse(CapturedMediaItemSchema, {
    id:
      typeof id === 'string' && id
        ? id.slice(0, MAX_MEDIA_ID_LENGTH)
        : `auto-${index}`,
    kind,
    variants: isPhoto ? [] : value['variants'],
    hasHls: !isPhoto && (value['hasHls'] === true || !!playlist),
    hlsUrl:
      kind === 'video' && typeof unavailableReason !== 'string'
        ? (value['hlsUrl'] ?? playlist)
        : undefined,
    imageUrl: value['imageUrl'],
    durationMs: value['durationMs'],
    originalSize: value['originalSize'],
    sourceAuthor: value['sourceAuthor'],
    sourcePostId: value['sourcePostId'],
    altText:
      typeof altText === 'string' && altText
        ? altText.slice(0, 1000)
        : undefined,
    unavailableReason:
      typeof unavailableReason === 'string'
        ? unavailableReason.slice(0, 160)
        : undefined,
  })

  return result.success ? result.output : undefined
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
    (a.hlsUrl && a.hlsUrl === b.hlsUrl)
    || (a.imageUrl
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

    const merged = {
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

    if (merged.kind !== 'video' || merged.unavailableReason !== undefined) {
      delete merged.hlsUrl
    }

    media[index] = merged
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

  const merged = {
    ...post,
    author: post.author ?? previous.author,
    createdAt: post.createdAt ?? previous.createdAt,
    text: previous.text.length > post.text.length ? previous.text : post.text,
    media: mergeMedia(previous.media, post.media),
  }

  if (merged.broadcastId === undefined && previous.relatedBroadcastId) {
    merged.relatedBroadcastId ??= previous.relatedBroadcastId
  }

  return merged
}
