import * as v from 'valibot'
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_DOWNLOAD_BUTTON_POSITION,
  DEFAULT_FILENAME_TEMPLATE,
  DEFAULT_QUALITY,
  DOWNLOAD_BUTTON_POSITION_OPTIONS,
  MAX_CONCURRENCY,
  QUALITY_OPTIONS,
} from '~/features/preferences/constants'
import { validateFilenameTemplate } from '~/features/preferences/filename'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Rendition choices available in the quality selector.
 */
export const QualityPreferenceSchema = v.picklist(
  QUALITY_OPTIONS.map(option => option.value),
)

/**
 * X animations can keep the original MP4 or be converted to GIF.
 */
export const GifDownloadFormatSchema = v.picklist(['mp4', 'gif'])

/**
 * Supported placements for the optional post download button.
 */
export const DownloadButtonPositionSchema = v.picklist(
  DOWNLOAD_BUTTON_POSITION_OPTIONS.map(option => option.value),
)

/**
 * File jobs require a valid template even when preferences allow a default.
 */
export const FilenameTemplateSchema = v.pipe(
  v.string(),
  v.check(template => !validateFilenameTemplate(template)),
)

/**
 * The form and the stored object use the same field-level defaults.
 */
export const PreferenceFields = {
  concurrency: v.fallback(
    v.pipe(SafeIntegerSchema, v.minValue(1), v.maxValue(MAX_CONCURRENCY)),
    DEFAULT_CONCURRENCY,
  ),
  downloadButtonPosition: v.fallback(
    DownloadButtonPositionSchema,
    DEFAULT_DOWNLOAD_BUTTON_POSITION,
  ),
  filenameTemplate: v.fallback(
    FilenameTemplateSchema,
    DEFAULT_FILENAME_TEMPLATE,
  ),
  gifDownloadFormat: v.fallback(GifDownloadFormatSchema, 'mp4'),
  quality: v.fallback(QualityPreferenceSchema, DEFAULT_QUALITY),
  saveAs: v.fallback(v.boolean(), false),
  useNewUi: v.fallback(v.boolean(), false),
}

/**
 * Missing or invalid fields fall back independently so a legacy setting
 * cannot reset unrelated choices. An absent storage entry uses all defaults.
 */
export const DownloadPreferencesSchema = v.pipe(
  v.fallback(RecordSchema, {}),
  v.object(PreferenceFields),
)
