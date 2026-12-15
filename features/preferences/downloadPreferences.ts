import { mapAsync } from '@ntnyq/utils'
import { storage } from '#imports'
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_DOWNLOAD_BUTTON_POSITION,
  DEFAULT_FILENAME_TEMPLATE,
  DEFAULT_QUALITY,
} from './constants'
import { normalizePreferences } from './preferences'
import type { QualityPreference } from '~/types/video'
import type {
  DownloadButtonPosition,
  DownloadPreferences,
  GifDownloadFormat,
} from './types'

/**
 * Preference for prompting the user to choose a location for each download.
 */
export const saveAsSetting = storage.defineItem<boolean>('local:saveAs', {
  fallback: false,
})
/**
 * Preference for enabling the post download icon with click and double-click actions.
 */
export const toolbarButtonSetting = storage.defineItem<boolean>(
  'local:useNewUi',
  {
    fallback: false,
  },
)
/**
 * Placement of the opt-in download icon in a post.
 */
export const downloadButtonPositionSetting =
  storage.defineItem<DownloadButtonPosition>('local:downloadButtonPosition', {
    fallback: DEFAULT_DOWNLOAD_BUTTON_POSITION,
  })
/**
 * Maximum number of downloads the queue can start concurrently.
 */
export const concurrencySetting = storage.defineItem<number>(
  'local:concurrency',
  {
    fallback: DEFAULT_CONCURRENCY,
  },
)
/**
 * Default quality preference used when the user has no explicit rendition selection.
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
 */
export const filenameTemplateSetting = storage.defineItem<string>(
  'local:filenameTemplate',
  { fallback: DEFAULT_FILENAME_TEMPLATE },
)

const settings = {
  saveAs: saveAsSetting,
  quality: qualitySetting,
  filenameTemplate: filenameTemplateSetting,
  concurrency: concurrencySetting,
  useNewUi: toolbarButtonSetting,
  downloadButtonPosition: downloadButtonPositionSetting,
  gifDownloadFormat: gifDownloadFormatSetting,
} satisfies Record<keyof DownloadPreferences, unknown>

const keys = Object.keys(settings) as (keyof DownloadPreferences)[]

export function watchDownloadPreferences(
  update: (key: keyof DownloadPreferences, value: unknown) => void,
) {
  return keys.map(key => settings[key].watch(value => update(key, value)))
}

/**
 * Read and validate all stored preferences using the same keys as the
 * subscription.
 */
export async function readDownloadPreferences() {
  const entries = await mapAsync(
    keys,
    async key => [key, await settings[key].getValue()] as const,
  )

  return normalizePreferences(Object.fromEntries(entries))
}
