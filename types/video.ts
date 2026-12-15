import type { InferOutput } from 'valibot'
import type {
  MediaAttributionSchema,
  MediaItemSchema,
} from '~/schemas/media/item'
import type { MediaPostSchema } from '~/schemas/media/post'
import type { PageMediaSnapshotSchema } from '~/schemas/media/snapshot'
import type { VideoVariantSchema } from '~/schemas/media/variant'
import type { QualityPreferenceSchema } from '~/schemas/preference/download'
import type { VideoMediaKindSchema } from '~/schemas/shared/media'

/**
 * MP4 rendition strategies available in download settings. Resolution caps use
 * the short edge, with the smallest known rendition as a fallback.
 */
export type QualityPreference = InferOutput<typeof QualityPreferenceSchema>

/**
 * A downloadable MP4 rendition of an X video or animated GIF.
 */
export type VideoVariant = InferOutput<typeof VideoVariantSchema>

/**
 * Downloadable media types recognized from X metadata or a matching GIF preview.
 */
export type VideoMediaKind = InferOutput<typeof VideoMediaKindSchema>

/**
 * Attribution stored per item because shared media can have different creators.
 */
export type MediaAttribution = InferOutput<typeof MediaAttributionSchema>

/**
 * Normalized media shared by capture, selection and display.
 */
export type MediaItem = InferOutput<typeof MediaItemSchema>

/**
 * Normalized post or standalone broadcast entry shown in the download workspace.
 */
export type MediaPost = InferOutput<typeof MediaPostSchema>

/**
 * Snapshot of downloadable media available to the current tab.
 */
export type PageMediaSnapshot = InferOutput<typeof PageMediaSnapshotSchema>
