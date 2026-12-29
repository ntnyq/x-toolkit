import { mapAsync } from '@ntnyq/utils'
import { objectEntries } from '@vueuse/core'
import { storage } from '#imports'
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_DOWNLOAD_BUTTON_POSITION,
  DEFAULT_MIXED_MEDIA_PRIORITY,
  DEFAULT_QUALITY,
} from '../constants/download'
import { DEFAULT_FILENAME_TEMPLATE } from '../constants/filename'
import { normalizePreferences } from './preferences'
import type { QualityPreference } from '~/types/video'
import type {
  DownloadButtonPosition,
  DownloadPreferences,
  GifDownloadFormat,
  MixedMediaPriority,
} from '../types'

/**
 * Preference for prompting the user to choose a location for each download.
 * @default false
 */
export const saveAsSetting = storage.defineItem<boolean>('local:saveAs', {
  fallback: false,
})
/**
 * Preference for enabling the post download icon with click and double-click actions.
 * @default false
 */
export const toolbarButtonSetting = storage.defineItem<boolean>(
  'local:useNewUi',
  {
    fallback: false,
  },
)
/**
 * Placement of the opt-in download icon in a post.
 * @default 'actionRow'
 */
export const downloadButtonPositionSetting =
  storage.defineItem<DownloadButtonPosition>('local:downloadButtonPosition', {
    fallback: DEFAULT_DOWNLOAD_BUTTON_POSITION,
  })
/**
 * Selection used when double-clicking the download icon on a mixed post.
 * @default 'video'
 */
export const mixedMediaPrioritySetting = storage.defineItem<MixedMediaPriority>(
  'local:mixedMediaPriority',
  { fallback: DEFAULT_MIXED_MEDIA_PRIORITY },
)
/**
 * Maximum number of downloads the queue can start concurrently.
 * @default 3
 */
export const concurrencySetting = storage.defineItem<number>(
  'local:concurrency',
  {
    fallback: DEFAULT_CONCURRENCY,
  },
)
/**
 * Default quality preference used when the user has no explicit rendition selection.
 * @default 'highest'
 */
export const qualitySetting = storage.defineItem<QualityPreference>(
  'local:quality',
  { fallback: DEFAULT_QUALITY },
)
/**
 * Output format used for X animated GIFs.
 * @default 'mp4'
 */
export const gifDownloadFormatSetting = storage.defineItem<GifDownloadFormat>(
  'local:gifDownloadFormat',
  { fallback: 'mp4' },
)
/**
 * User-defined template for generating media filenames.
 * @default DEFAULT_FILENAME_TEMPLATE
 */
export const filenameTemplateSetting = storage.defineItem<string>(
  'local:filenameTemplate',
  { fallback: DEFAULT_FILENAME_TEMPLATE },
)

/**
 * Storage item for each field in the normalized download preferences.
 */
const settings = {
  saveAs: saveAsSetting,
  quality: qualitySetting,
  filenameTemplate: filenameTemplateSetting,
  concurrency: concurrencySetting,
  useNewUi: toolbarButtonSetting,
  downloadButtonPosition: downloadButtonPositionSetting,
  mixedMediaPriority: mixedMediaPrioritySetting,
  gifDownloadFormat: gifDownloadFormatSetting,
} satisfies Record<keyof DownloadPreferences, unknown>

/**
 * Typed storage entries shared by the initial read and subsequent subscriptions.
 */
const preferenceEntries = objectEntries(settings)

/**
 * Subscribes to individual storage changes before the initial read.
 *
 * @param update - Receives the changed field and its unvalidated value.
 * @returns One unsubscribe function per preference.
 */
export function watchDownloadPreferences(
  update: (key: keyof DownloadPreferences, value: unknown) => void,
) {
  return preferenceEntries.map(([key, setting]) =>
    setting.watch(value => update(key, value)),
  )
}

/**
 * Reads the same storage entries used by the preference subscriptions.
 *
 * @returns Normalized preferences with defaults for missing or invalid fields.
 */
export async function readDownloadPreferences() {
  const entries = await mapAsync(
    preferenceEntries,
    async ([key, setting]) => [key, await setting.getValue()] as const,
  )

  return normalizePreferences(Object.fromEntries(entries))
}
