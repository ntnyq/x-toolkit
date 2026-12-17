import * as v from 'valibot'
import {
  DownloadPreferencesSchema,
  PreferenceFields,
} from '~/schemas/preference/download'
import type { QualityPreference } from '~/types/video'
import type {
  DownloadButtonPosition,
  DownloadPreferences,
  GifDownloadFormat,
  MixedMediaPriority,
} from '../types'

/**
 * Resolves a stored quality value to a supported preference.
 *
 * @param value - Untrusted quality value from storage or a form control.
 * @returns The supported preference, falling back to highest quality.
 */
export function normalizeQuality(value: unknown): QualityPreference {
  return v.parse(PreferenceFields.quality, value)
}

/**
 * Enable the toolbar icon only when storage contains an explicit opt-in.
 *
 * @param value - Unvalidated toolbar button preference read from storage.
 */
export function normalizeUseNewUi(value: unknown): boolean {
  return v.parse(PreferenceFields.useNewUi, value)
}

/**
 * Resolves the stored icon placement, defaulting to the action row.
 *
 * @param value - Untrusted placement from storage or the settings form.
 * @returns The supported placement.
 */
export function normalizeDownloadButtonPosition(
  value: unknown,
): DownloadButtonPosition {
  return v.parse(PreferenceFields.downloadButtonPosition, value)
}

/**
 * Resolves the double-click choice before saving the download settings.
 *
 * @param value - Untrusted selection from the preference control.
 * @returns A supported mode, defaulting to videos.
 */
export function normalizeMixedMediaPriority(
  value: unknown,
): MixedMediaPriority {
  return v.parse(PreferenceFields.mixedMediaPriority, value)
}

/**
 * Defaults older and invalid GIF preferences to the original MP4.
 *
 * @param value - Untrusted GIF format from storage or the settings form.
 * @returns GIF only when explicitly selected; otherwise MP4.
 */
export function normalizeGifDownloadFormat(value: unknown): GifDownloadFormat {
  return v.parse(PreferenceFields.gifDownloadFormat, value)
}

/**
 * Validates stored preferences and supplies safe defaults for invalid fields.
 *
 * @param value - Untrusted preferences read from extension storage.
 * @returns Effective preferences with supported formats, limits, and UI settings.
 */
export function normalizePreferences(value: unknown): DownloadPreferences {
  return v.parse(DownloadPreferencesSchema, value)
}
