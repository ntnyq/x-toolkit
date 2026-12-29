import * as v from 'valibot'
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_DOWNLOAD_BUTTON_POSITION,
  DEFAULT_MIXED_MEDIA_PRIORITY,
  DEFAULT_QUALITY,
  DOWNLOAD_BUTTON_POSITION_OPTIONS,
  MAX_CONCURRENCY,
  MIXED_MEDIA_PRIORITY_OPTIONS,
  QUALITY_OPTIONS,
} from '~/features/preferences/constants/download'
import { DEFAULT_FILENAME_TEMPLATE } from '~/features/preferences/constants/filename'
import { validateFilenameTemplate } from '~/features/preferences/utils/filename'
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
  /**
   * Maximum number of simultaneous downloads.
   * @default 3
   */
  concurrency: v.fallback(
    v.pipe(SafeIntegerSchema, v.minValue(1), v.maxValue(MAX_CONCURRENCY)),
    DEFAULT_CONCURRENCY,
  ),
  /**
   * Placement of the download button when enabled on posts.
   * @default 'actionRow'
   */
  downloadButtonPosition: v.fallback(
    DownloadButtonPositionSchema,
    DEFAULT_DOWNLOAD_BUTTON_POSITION,
  ),
  /**
   * Pattern expanded to generate the filename before adding the extension.
   * @default DEFAULT_FILENAME_TEMPLATE
   */
  filenameTemplate: v.fallback(
    FilenameTemplateSchema,
    DEFAULT_FILENAME_TEMPLATE,
  ),
  /**
   * Output format for animations served by X as MP4 videos.
   * @default 'mp4'
   */
  gifDownloadFormat: v.fallback(GifDownloadFormatSchema, 'mp4'),
  /**
   * Media to download on a toolbar double-click when multiple types are available.
   * @default 'video'
   */
  mixedMediaPriority: v.fallback(
    v.picklist(MIXED_MEDIA_PRIORITY_OPTIONS.map(option => option.value)),
    DEFAULT_MIXED_MEDIA_PRIORITY,
  ),
  /**
   * Rendition preference when the user has not selected a specific version.
   * @default 'highest'
   */
  quality: v.fallback(QualityPreferenceSchema, DEFAULT_QUALITY),
  /**
   * Prompt for a save location for each download.
   * @default false
   */
  saveAs: v.fallback(v.boolean(), false),
  /**
   * Move download to a standalone icon on individual posts.
   * @default false
   */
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
