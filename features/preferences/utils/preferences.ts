import * as v from 'valibot'
import {
  DownloadPreferencesSchema,
  PreferenceFields,
} from '~/schemas/preference/download'
import type { DownloadButtonPosition, DownloadPreferences } from '../types'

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
 * Validates stored preferences and supplies safe defaults for invalid fields.
 *
 * @param value - Untrusted preferences read from extension storage.
 * @returns Effective preferences with supported formats, limits, and UI settings.
 */
export function normalizePreferences(value: unknown): DownloadPreferences {
  return v.parse(DownloadPreferencesSchema, value)
}
