import type { QualityPreference } from '~/types/video'

/**
 * Placement of the opt-in post download button in the action bar or beside the post menu.
 */
export type DownloadButtonPosition = 'actionRow' | 'postHeader'

/**
 * Output formats available when X labels the source as an animated GIF.
 */
export type GifDownloadFormat = 'gif' | 'mp4'

/**
 * Normalized settings shared by download controls and background tasks.
 */
export interface DownloadPreferences {
  /**
   * Maximum number of transfers allowed to run concurrently, from 1 to 6.
   * @default 3
   */
  concurrency: number
  /**
   * Placement of the opt-in download icon within each post.
   * @default 'actionRow'
   */
  downloadButtonPosition: DownloadButtonPosition
  /**
   * Filename pattern using author, date, postId, index, and quality tokens.
   * @default '{author}_{date}_{postId}_{index}_{quality}'
   */
  filenameTemplate: string
  /**
   * Whether to retain X's MP4 or convert it to a GIF.
   * @default 'mp4'
   */
  gifDownloadFormat: GifDownloadFormat
  /**
   * Preferred strategy for selecting a downloadable MP4 version.
   * @default 'highest'
   */
  quality: QualityPreference
  /**
   * Whether the browser should prompt for a save location for each video.
   * @default false
   */
  saveAs: boolean
  /**
   * Whether post downloads use the icon UI with single- and double-click actions.
   * @default false
   */
  useNewUi: boolean
}
