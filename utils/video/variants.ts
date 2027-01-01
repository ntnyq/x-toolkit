import { isArray, last, orderBy } from '@ntnyq/utils'
import * as v from 'valibot'
import { CapturedVariantSchema } from '~/schemas/media/variant'
import { VideoMediaKindSchema } from '~/schemas/shared/media'
import { MAX_VIDEO_VARIANTS } from '../../constants/video'
import { normalizeVideoUrl } from './url'
import type {
  QualityPreference,
  VideoMediaKind,
  VideoVariant,
} from '../../types/video'

export { normalizeVideoUrl }

/**
 * Recognizes X's downloadable post media kinds.
 *
 * @param value - Media type received at a capture or request boundary.
 * @returns Whether the value is an X video or animated GIF identifier.
 */
export function isVideoMediaKind(value: unknown): value is VideoMediaKind {
  return v.is(VideoMediaKindSchema, value)
}

/**
 * Identifies a DOM-only GIF when X serves both its animation and matching GIF thumbnail.
 *
 * @param url - Candidate video source exposed by the player.
 * @param poster - Thumbnail URL whose GIF identifier must match the source.
 * @returns Whether the source and thumbnail together identify an X GIF.
 */
export function isXGifPreview(url: string, poster: string): boolean {
  const source = normalizeVideoUrl(url)

  if (!source || !poster) {
    return false
  }

  const [, id] =
    /^\/tweet_video\/([\w-]+)\.mp4$/.exec(new URL(source).pathname) ?? []

  if (!id) {
    return false
  }

  try {
    const thumbnail = new URL(poster)
    const path = `/tweet_video_thumb/${id}`

    return (
      thumbnail.origin === 'https://pbs.twimg.com'
      && !thumbnail.username
      && !thumbnail.password
      && [path, `${path}.jpg`].includes(thumbnail.pathname)
    )
  } catch {
    return false
  }
}

/**
 * Normalizes up to 32 media versions and deduplicates them by MP4 URL.
 * Keeps the highest valid bitrate per URL and sorts by pixel count, then bitrate.
 *
 * @param value - Untrusted array of media versions.
 * @returns Valid MP4 versions, or an empty array when none can be used.
 */
export function normalizeVariants(value: unknown): VideoVariant[] {
  if (!isArray(value)) {
    return []
  }

  const variantByUrl = new Map<string, VideoVariant>()

  for (const item of value.slice(0, MAX_VIDEO_VARIANTS)) {
    const result = v.safeParse(CapturedVariantSchema, item)

    if (!result.success) {
      continue
    }

    const { url, bitrate } = result.output
    const previous = variantByUrl.get(url)

    if (previous) {
      previous.bitrate = Math.max(previous.bitrate, bitrate)
      continue
    }

    const size = new URL(url).pathname.match(/\/(\d{2,5})x(\d{2,5})\//)

    variantByUrl.set(url, {
      url,
      bitrate,
      width: Number(size?.[1] ?? 0),
      height: Number(size?.[2] ?? 0),
    })
  }

  return sortVariants([...variantByUrl.values()])
}

/**
 * Dimensions in pixels and bitrate in bits per second used to rank MP4 and HLS renditions.
 * Zero indicates an unknown measurement.
 */
type VariantQuality = Pick<VideoVariant, 'width' | 'height' | 'bitrate'>

/**
 * Ranks renditions by descending pixel count, then descending bitrate.
 *
 * @template T - Rendition type whose source and metadata are preserved.
 * @param variants - MP4 or HLS renditions in source order.
 * @returns A sorted copy that preserves the original order of ties.
 */
export function sortVariants<T extends VariantQuality>(variants: readonly T[]) {
  return orderBy(
    variants,
    [variant => variant.width * variant.height, variant => variant.bitrate],
    { directions: 'desc' },
  )
}

/**
 * Selects a normalized MP4 version according to the saved quality preference.
 * Portrait caps use the shorter edge; if no known resolution fits, the smallest is used.
 *
 * @param variants - Available versions, which are normalized without mutating the input.
 * @param preference - Highest, smallest, or a maximum short-edge resolution.
 * @returns The selected version, or undefined when no valid MP4 version exists.
 */
export function selectPreferredVariant(
  variants: VideoVariant[],
  preference: QualityPreference,
): VideoVariant | undefined {
  return selectVariantFromSortedList(normalizeVariants(variants), preference)
}

/**
 * Applies the saved preference to a validated, descending quality list.
 * If no size fits the cap, use the lowest-ranked known size or the first entry if all sizes are unknown.
 *
 * @template T - Rendition type returned with its original metadata.
 * @param sortedVariants - Renditions ordered by `sortVariants`.
 * @param preference - Highest quality, smallest size, or a short-edge limit in pixels.
 * @returns The preferred rendition, or undefined for an empty list.
 */
export function selectVariantFromSortedList<T extends VariantQuality>(
  sortedVariants: readonly T[],
  preference: QualityPreference | `${number}p`,
) {
  if (preference === 'highest') {
    return sortedVariants[0]
  }

  if (preference === 'smallest') {
    // Compare all renditions by pixel count if any bitrate is missing.
    const hasAllBitrates = sortedVariants.every(variant => variant.bitrate > 0)

    return orderBy(sortedVariants, variant =>
      hasAllBitrates
        ? variant.bitrate
        : variant.width * variant.height || Infinity,
    )[0]
  }

  const maxShortEdgePx = Number(preference.slice(0, -1))
  const variantsWithDimensions = sortedVariants.filter(
    variant => variant.width > 0 && variant.height > 0,
  )

  return (
    variantsWithDimensions.find(
      variant => Math.min(variant.width, variant.height) <= maxShortEdgePx,
    )
    ?? last(variantsWithDimensions)
    ?? sortedVariants[0]
  )
}

/**
 * Formats the resolution and optional bitrate of an MP4 version for display.
 *
 * @param variant - Normalized video version to describe.
 * @param originalLabel - Fallback for unknown dimensions. Defaults to `Original MP4`.
 * @returns A resolution or fallback label, followed by Mbps when bitrate is available.
 */
export function formatVariant(
  variant: Omit<VideoVariant, 'url'> & { url?: string },
  originalLabel = 'Original MP4',
): string {
  const size =
    variant.width && variant.height
      ? `${variant.width} × ${variant.height}`
      : originalLabel

  return variant.bitrate
    ? `${size} · ${(variant.bitrate / 1_000_000).toFixed(2)} Mbps`
    : size
}

/**
 * Estimates MP4 size from the reported bitrate and playback duration.
 *
 * @param variant - Rendition with a bitrate in bits per second, or zero when unknown.
 * @param durationMs - Playback duration in milliseconds. Defaults to zero when unknown.
 * @returns The estimate rounded to whole bytes, or undefined for a nonpositive or non-finite estimate.
 */
export function estimateVariantBytes(
  variant: Pick<VideoVariant, 'bitrate'>,
  durationMs = 0,
) {
  // Convert milliseconds to seconds and bits to bytes (1,000 × 8).
  const bytes = (durationMs * variant.bitrate) / 8000

  return bytes > 0 && Number.isFinite(bytes) ? Math.round(bytes) : undefined
}
