import { isArray, isNonEmptyString, isString, isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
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
import { sortVariants } from './variants'
import type { MediaItem, MediaPost } from '../../types/video'

/**
 * Finds the first usable HLS master or media playlist in a video capture.
 *
 * @param variants - Raw renditions in the order supplied by X.
 * @returns The normalized playlist URL, or undefined if none passes validation within the variant limit.
 */
function readVideoPlaylist(variants: unknown) {
  if (isArray(variants)) {
    for (const variant of variants.slice(0, MAX_VIDEO_VARIANTS)) {
      const url = isRecord(variant) ? variant['url'] : undefined

      // Normalized popup snapshots contain only MP4 variants.
      if (
        !isString(url)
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
 *
 * @param value - Captured media fields, including any MP4 variants or HLS playlist.
 * @param index - One-based media position used to generate a missing ID.
 * @returns A normalized item, including explicitly unavailable media, or undefined for invalid input.
 */
export function normalizeMediaItem(
  value: unknown,
  index: number,
): MediaItem | undefined {
  if (!isRecord(value)) {
    return
  }

  const { id, kind, altText, unavailableReason } = value
  const isPhoto = kind === MEDIA_KINDS.photo
  const playlist =
    !isPhoto && !value['hlsUrl']
      ? readVideoPlaylist(value['variants'])
      : undefined
  const result = v.safeParse(CapturedMediaItemSchema, {
    id: isNonEmptyString(id)
      ? id.slice(0, MAX_MEDIA_ID_LENGTH)
      : `auto-${index}`,
    kind,
    variants: isPhoto ? [] : value['variants'],
    hasHls: !isPhoto && (value['hasHls'] === true || !!playlist),
    hlsUrl:
      kind === MEDIA_KINDS.video && !isString(unavailableReason)
        ? (value['hlsUrl'] ?? playlist)
        : undefined,
    imageUrl: value['imageUrl'],
    durationMs: value['durationMs'],
    originalSize: value['originalSize'],
    sourceAuthor: value['sourceAuthor'],
    sourcePostId: value['sourcePostId'],
    // Truncate both text fields to the lengths accepted by CapturedMediaItemSchema.
    altText: isNonEmptyString(altText) ? altText.slice(0, 1000) : undefined,
    unavailableReason: isString(unavailableReason)
      ? unavailableReason.slice(0, 160)
      : undefined,
  })

  return result.success ? result.output : undefined
}

/**
 * Matches prefixed X media keys and decimal IDs across captures of a post.
 *
 * @param id - Identifier from a normalized media item.
 * @returns Undefined for local DOM or generated IDs, otherwise the decimal ID or original key.
 */
function getStableMediaId(id: string) {
  if (!/^(?:dom|auto)-/.test(id)) {
    return normalizeMediaId(id) ?? id
  }
}

/**
 * Compares stable IDs first, falling back to source URLs when either ID is local.
 *
 * @param a - Previously collected media item.
 * @param b - Candidate from the same post.
 * @returns Whether the two observations should share one position in the post.
 */
function isSameMedia(a: MediaItem, b: MediaItem) {
  const firstId = getStableMediaId(a.id)
  const secondId = getStableMediaId(b.id)

  if (firstId && secondId) {
    return firstId === secondId
  }

  if ((a.kind === MEDIA_KINDS.photo) !== (b.kind === MEDIA_KINDS.photo)) {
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
    // A partial player capture can have a local position but no MP4 source yet.
    || (!firstId
      && !secondId
      && a.id === b.id
      && (!a.variants.length || !b.variants.length)
      && a.kind !== MEDIA_KINDS.photo)
  )
}

/**
 * Merges matching media and keeps the highest bitrate for each shared MP4 URL.
 * Explicit unavailability survives partial responses that omit the restriction.
 *
 * @param sources - Media lists from the same post, in capture order.
 * @returns Distinct items in first-seen order, capped at the per-post limit.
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
    const shouldKeepVideo =
      item.kind === MEDIA_KINDS.photo && previous.kind !== MEDIA_KINDS.photo

    const merged = {
      ...(shouldKeepVideo ? item : previous),
      ...(shouldKeepVideo ? previous : item),
      id: getStableMediaId(previous.id) ? previous.id : item.id,
      hasHls: previous.hasHls || item.hasHls,
      variants: sortVariants([...variantByUrl.values()]).slice(
        0,
        MAX_VIDEO_VARIANTS,
      ),
    }

    if (
      merged.kind !== MEDIA_KINDS.video
      || !isUndefined(merged.unavailableReason)
    ) {
      delete merged.hlsUrl
    }

    media[index] = merged
  }

  return media
}

/**
 * Combines media, author details and broadcast links across captures of the same post.
 *
 * @param previous - Cached capture, if available.
 * @param post - Latest capture, which takes precedence for equally long previews.
 * @returns The merged post with the longer preview, or the latest capture unchanged without a matching post.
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

  if (isUndefined(merged.broadcastId) && previous.relatedBroadcastId) {
    merged.relatedBroadcastId ??= previous.relatedBroadcastId
  }

  return merged
}
