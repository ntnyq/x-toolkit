/**
 * Maximum number of concurrent playlist lookups for visible media.
 */
export const MAX_CONCURRENT_HLS_LOOKUPS = 4

/**
 * Tabs in the download workspace.
 */
export const MEDIA_VIEWS = {
  /**
   * Review downloads and queue progress.
   */
  history: 'history',
  /**
   * Browse media on the current page.
   */
  videos: 'videos',
} as const

/**
 * Tab selected when opening the download workspace.
 */
export type MediaView = (typeof MEDIA_VIEWS)[keyof typeof MEDIA_VIEWS]

/**
 * Request shape used by quick download controls.
 */
export const QUICK_DOWNLOAD_MODES = {
  /**
   * Submit all matching items as a batch.
   */
  batch: 'batch',
  /**
   * Submit the only matching item.
   */
  single: 'single',
} as const

/**
 * Submission mode for the current media selection.
 */
export type QuickDownloadMode =
  (typeof QUICK_DOWNLOAD_MODES)[keyof typeof QUICK_DOWNLOAD_MODES]
