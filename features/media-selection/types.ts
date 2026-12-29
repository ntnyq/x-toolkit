import type {
  MediaItem,
  MediaPost,
  QualityPreference,
  VideoVariant,
} from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'

/**
 * Direct MP4 source or HLS rendition identified without a playlist URL.
 */
export type QualityChoice =
  | VideoVariant
  | (ReplayRendition & { hls: true; url?: never })

/**
 * Manual quality choices and batch selection exclusions for the current page.
 */
export interface MediaSelectionState {
  /**
   * Downloadable media explicitly excluded from the batch selection.
   */
  excludedKeys: string[]
  /**
   * Manual quality choices indexed by post identifier and one-based media position.
   */
  variantUrlByKey: Record<string, string>
}

/**
 * Media entry with the quality and batch selection resolved for display.
 */
export interface MediaSelectionRow {
  /**
   * Includes original photos and available MP4 or HLS videos.
   */
  canDownload: boolean
  /**
   * Whether this downloadable row belongs to the selected batch.
   */
  checked: boolean
  /**
   * Stable post and media identity shared by selection and download requests.
   */
  key: string
  /**
   * Whether an HLS source still lacks a lookup result.
   */
  loadingChoices: boolean
  /**
   * Available versions and stream format for this media entry.
   */
  media: MediaItem
  /**
   * One-based media position within its own post.
   */
  mediaIndex: number
  /**
   * Post metadata retained for batch requests and filenames.
   */
  post: MediaPost
  /**
   * Saved preference passed to the background for automatic HLS selection.
   */
  quality: QualityPreference
  /**
   * Sorted MP4 and HLS choices, including automatic HLS when unresolved.
   */
  variants: QualityChoice[]
  /**
   * Effective manual quality choice or preferred video version.
   */
  variant?: QualityChoice
}

/**
 * Filters for a download action.
 */
export interface MediaSelectionScope {
  /**
   * Optional one-based position for a single-item action within the selected post.
   */
  mediaIndex?: number
  /**
   * Requests only the cover of the targeted player.
   * @default false
   */
  posterOnly?: boolean
  /**
   * Optional post filter for a per-post download action.
   */
  postId?: string
}
