import type { InferOutput } from 'valibot'
import type {
  DownloadButtonPositionSchema,
  DownloadPreferencesSchema,
  GifDownloadFormatSchema,
} from '~/schemas/preference/download'
import type { PostBarSchema } from '~/schemas/preference/postBar'

/**
 * Layout and action choices shared by the settings page and post controls.
 */
export type PostBarPreferences = InferOutput<typeof PostBarSchema>

/**
 * Placement of the opt-in post download button in the action bar or beside the post menu.
 */
export type DownloadButtonPosition = InferOutput<
  typeof DownloadButtonPositionSchema
>

/**
 * Output formats available when X labels the source as an animated GIF.
 */
export type GifDownloadFormat = InferOutput<typeof GifDownloadFormatSchema>

/**
 * Normalized settings shared by download controls and background tasks.
 */
export type DownloadPreferences = InferOutput<typeof DownloadPreferencesSchema>

/**
 * Preferred media type or the entire post for toolbar double-click downloads.
 */
export type MixedMediaPriority = DownloadPreferences['mixedMediaPriority']
