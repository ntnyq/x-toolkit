/**
 * MP4 rendition strategies available in download settings. Resolution caps use
 * the short edge, with the smallest known rendition as a fallback.
 */
export type QualityPreference = '1080p' | '720p' | 'highest' | 'smallest'

/**
 * A downloadable MP4 rendition of an X video or animated GIF.
 */
export interface VideoVariant {
  /**
   * Video bitrate in bits per second, or zero when unavailable.
   */
  bitrate: number
  /**
   * Video height in pixels, or zero when the URL has no dimensions.
   */
  height: number
  /**
   * Validated HTTPS MP4 URL hosted on video.twimg.com.
   */
  url: string
  /**
   * Video width in pixels, or zero when the URL has no dimensions.
   */
  width: number
}

/**
 * Downloadable media types recognized from X metadata or a matching GIF preview.
 */
export type VideoMediaKind = 'animated_gif' | 'video'

/**
 * Attribution stored per item because shared media can have different creators.
 */
export interface MediaAttribution {
  /**
   * Original creator's screen name without the @ prefix.
   */
  sourceAuthor?: string
  /**
   * Original post identifier for shared media.
   */
  sourcePostId?: string
}

/**
 * Normalized media shared by capture, selection and display.
 */
export interface MediaItem extends MediaAttribution {
  /**
   * Whether an HLS stream exists, including media with no downloadable MP4.
   */
  hasHls: boolean
  /**
   * Media identifier from the response, or a locally generated fallback.
   */
  id: string
  /**
   * Downloadable MP4 versions ordered by pixel count and then bitrate.
   */
  variants: VideoVariant[]
  /**
   * Description provided by the author.
   */
  altText?: string
  /**
   * Playback time reported by X, in milliseconds.
   */
  durationMs?: number
  /**
   * Original photo or video poster on the X image host.
   */
  imageUrl?: string
  /**
   * Recognized X media type. Unknown sources and older captures may omit it.
   */
  kind?: 'photo' | VideoMediaKind
  /**
   * Original dimensions, independent of the selected video quality.
   */
  originalSize?: { height: number; width: number }
  /**
   * Presence disables all downloads, including poster downloads.
   * An empty string means X omitted the reason.
   */
  unavailableReason?: string
}

/**
 * Normalized post or standalone broadcast entry shown in the download workspace.
 */
export interface MediaPost {
  /**
   * Post identifier kept as a string to preserve large snowflake IDs.
   */
  id: string
  /**
   * Photos, videos and animated GIFs belonging to this post in media order.
   */
  media: MediaItem[]
  /**
   * Post text for display, limited to 280 characters when normalized.
   */
  text: string
  /**
   * Author screen name without the @ prefix, when available.
   */
  author?: string
  /**
   * Broadcast represented by this replay entry.
   */
  broadcastId?: string
  /**
   * Post creation time normalized to an ISO 8601 string, when available.
   */
  createdAt?: string
  /**
   * Broadcast shared by a timeline card.
   */
  relatedBroadcastId?: string
}

/**
 * Snapshot of downloadable media available to the current tab.
 */
export interface PageMediaSnapshot {
  /**
   * Whether the page response capture script has announced readiness.
   */
  captureReady: boolean
  /**
   * Captured posts associated with the current page or visible timeline.
   */
  posts: MediaPost[]
  /**
   * Post identifier in the current page URL, when viewing a post.
   */
  currentPostId?: string
}
