import * as v from 'valibot'
import { VideoUrlSchema } from '~/schemas/shared/media'
import { FiniteNumberSchema, SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Pixel dimension extracted from an MP4 path, or zero when unknown.
 */
const DimensionSchema = v.pipe(SafeIntegerSchema, v.minValue(0))

/**
 * Normalized MP4 rendition. A bitrate of zero means X supplied no usable rate.
 */
export const VideoVariantSchema = v.object({
  url: VideoUrlSchema,
  bitrate: v.pipe(FiniteNumberSchema, v.minValue(0)),
  width: DimensionSchema,
  height: DimensionSchema,
})

/**
 * Captures use both bitrate spellings. Dimensions are derived from the
 * normalized source path, regardless of any sizes supplied by the page.
 */
export const CapturedVariantSchema = v.pipe(
  RecordSchema,
  v.transform(({ url, bitrate, bit_rate: legacyBitrate }) => ({
    url,
    bitrate: bitrate ?? legacyBitrate,
  })),
  v.object({
    url: VideoVariantSchema.entries.url,
    /**
     * Bitrate in bits per second, or zero when missing or invalid.
     * @default 0
     */
    bitrate: v.fallback(VideoVariantSchema.entries.bitrate, 0),
  }),
)
