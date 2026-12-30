import type { InferOutput } from 'valibot'
import type {
  DownloadButtonPositionSchema,
  DownloadPreferencesSchema,
  GifDownloadFormatSchema,
} from '~/schemas/preference/download'
import type { PostBarSchema } from '~/schemas/preference/postBar'
import type { useReadingPreferences } from './composables/useReadingPreferences'
import type { CLEANUP_GROUPS } from './constants/cleanup'
import type { CLEANUP_FIELDS } from './constants/cleanupFields'
import type {
  PREFERENCE_DESTINATIONS,
  PREFERENCE_SECTIONS,
} from './constants/sections'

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

/**
 * Settings entries retain their original labels, icons and deep links.
 */
export type Section = (typeof PREFERENCE_SECTIONS)[number]

/**
 * Section or deep link accepted by the background settings router.
 */
export type PreferenceDestination = (typeof PREFERENCE_DESTINATIONS)[number]

/**
 * The master switch and each opt-in hiding rule.
 */
export type CleanupField = (typeof CLEANUP_FIELDS)[number]

/**
 * Individual hide rules, independent of the global pause state.
 */
export type CleanupRule = Exclude<CleanupField, 'enabled'>

/**
 * Selected editor and its corresponding preview scene.
 */
export type CleanupGroup = (typeof CLEANUP_GROUPS)[number]

/**
 * Live reading preferences and actions shared by settings and content tools.
 */
export type ReadingPreferences = ReturnType<typeof useReadingPreferences>
