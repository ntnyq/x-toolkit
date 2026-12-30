import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { MAX_MEDIA_ID_LENGTH, MAX_VIDEO_VARIANTS } from '~/constants/video'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import {
  HlsVideoUrlSchema,
  ImageUrlSchema,
  VideoMediaKindSchema,
} from '~/schemas/shared/media'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { omitUndefined, RecordSchema } from '~/schemas/shared/object'
import { normalizeVariants } from '~/utils/video/variants'
import { VideoVariantSchema } from './variant'

/**
 * Original creator and post for media shared by a different account.
 */
export const MediaAttributionSchema = v.object({
  sourceAuthor: v.fallback(v.optional(AuthorSchema), undefined),
  sourcePostId: v.fallback(v.optional(PostIdSchema), undefined),
})

/**
 * Known dimensions in pixels and playback durations in milliseconds exclude zero.
 */
const PositiveIntegerSchema = v.pipe(SafeIntegerSchema, v.minValue(1))

/**
 * Normalized media can retain local identifiers such as auto-1 and dom-2.
 * An unavailable item may have no source, even when its reason is empty.
 */
const ItemSchema = v.object({
  ...MediaAttributionSchema.entries,
  id: v.pipe(v.string(), v.nonEmpty(), v.maxLength(MAX_MEDIA_ID_LENGTH)),
  kind: v.optional(
    v.union([VideoMediaKindSchema, v.literal(MEDIA_KINDS.photo)]),
  ),
  hasHls: v.boolean(),
  hlsUrl: v.optional(HlsVideoUrlSchema),
  variants: v.pipe(
    v.array(VideoVariantSchema),
    v.maxLength(MAX_VIDEO_VARIANTS),
  ),
  imageUrl: v.optional(ImageUrlSchema),
  durationMs: v.optional(PositiveIntegerSchema),
  originalSize: v.optional(
    v.pipe(
      RecordSchema,
      v.object({
        width: PositiveIntegerSchema,
        height: PositiveIntegerSchema,
      }),
    ),
  ),
  altText: v.optional(v.pipe(v.string(), v.nonEmpty(), v.maxLength(1000))),
  unavailableReason: v.optional(v.pipe(v.string(), v.maxLength(160))),
})

/**
 * A usable source is required unless X explicitly marked this item unavailable.
 */
const SourceCheck = v.check<v.InferOutput<typeof ItemSchema>>(item => {
  const unavailable = !isUndefined(item.unavailableReason)

  if (
    item.hlsUrl
    && (!item.hasHls || item.kind !== MEDIA_KINDS.video || unavailable)
  ) {
    return false
  }

  if (item.kind === MEDIA_KINDS.photo) {
    return (
      !item.hasHls && !item.variants.length && (unavailable || !!item.imageUrl)
    )
  }

  return unavailable || item.hasHls || item.variants.length > 0
})

/**
 * Strict normalized media shape shared by posts and selection controls.
 */
export const MediaItemSchema = v.pipe(RecordSchema, ItemSchema, SourceCheck)

/**
 * Recover optional capture metadata independently. Normalize renditions
 * once, before checking whether the item still has a usable source.
 */
export const CapturedMediaItemSchema = v.pipe(
  v.object({
    ...ItemSchema.entries,
    kind: v.fallback(ItemSchema.entries.kind, undefined),
    hlsUrl: v.fallback(ItemSchema.entries.hlsUrl, undefined),
    imageUrl: v.fallback(ItemSchema.entries.imageUrl, undefined),
    durationMs: v.fallback(ItemSchema.entries.durationMs, undefined),
    originalSize: v.fallback(ItemSchema.entries.originalSize, undefined),
    variants: v.pipe(v.unknown(), v.transform(normalizeVariants)),
  }),
  v.transform(item => ({
    ...item,
    hasHls: item.hasHls || !!item.hlsUrl,
  })),
  SourceCheck,
  v.transform(item => omitUndefined(item)),
)
