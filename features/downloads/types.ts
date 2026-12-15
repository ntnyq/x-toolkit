import type { MediaAttribution, VideoMediaKind } from '~/types/video'
import type { DOWNLOAD_ACTIONS, DOWNLOAD_STATES } from './constants'

/**
 * Operation requested for a browser download or queue entry.
 */
export type DownloadAction = (typeof DOWNLOAD_ACTIONS)[number]

/**
 * Transfer state of a browser download or queue entry.
 */
export type DownloadState = (typeof DOWNLOAD_STATES)[number]

/**
 * Validated request to fetch one source rendition for a post's media item.
 */
export interface VideoDownloadRequest extends MediaAttribution {
  /**
   * One-based position of the video within its post, from 1 to 16.
   */
  mediaIndex: number
  /**
   * Identifier of the post that owns the requested video.
   */
  postId: string
  /**
   * Message discriminator for a single-video download request.
   */
  type: 'download-video'
  /**
   * Validated HTTPS MP4 URL hosted on video.twimg.com.
   */
  url: string
  /**
   * Author screen name without the @ prefix, when available.
   */
  author?: string
  /**
   * Post creation time normalized to an ISO 8601 string, when available.
   */
  createdAt?: string
  /**
   * X media type used to choose the output format.
   */
  kind?: VideoMediaKind
  /**
   * Stable numeric X media identifier, when provided by the capture.
   */
  mediaId?: string
}

/**
 * Photos and posters are fetched and saved as local files in a task tab.
 */
export interface ImageDownloadRequest extends Omit<
  VideoDownloadRequest,
  'kind' | 'mediaId' | 'type' | 'url'
> {
  /**
   * Distinguishes a poster from a post photo at the same position.
   */
  kind: 'photo' | 'poster'
  /**
   * Identifies the separate image validation and save path.
   */
  type: 'download-image'
  /**
   * Canonical HTTPS image URL on pbs.twimg.com.
   */
  url: string
}

/**
 * A selectable download submitted by a trusted extension surface.
 */
export type DownloadRequest = ImageDownloadRequest | VideoDownloadRequest

/**
 * Acceptance or failure reported by the native MP4 download manager.
 */
export type EnqueueResult =
  | {
      /**
       * Accepted native identifier, or a negative identifier for a queued task.
       */
      downloadId: number
      /**
       * Indicates that the queue or browser accepted or already owns the task.
       */
      ok: true
    }
  | {
      /**
       * Application error code or native browser message describing the failure.
       */
      error: string
      /**
       * Indicates that the download could not be started.
       */
      ok: false
    }

/**
 * Persisted extension-owned MP4 task used to reconcile the queue with native download history.
 */
export interface DownloadRecord {
  /**
   * Requested MP4 filename retained as a fallback for browser records.
   */
  filename: string
  /**
   * Native download identifier, or a negative identifier for work still in the queue.
   */
  id: number
  /**
   * Validated request retained to identify and retry the download.
   */
  request: VideoDownloadRequest
  /**
   * Last observed byte count, retained when native history is erased.
   */
  bytesReceived?: number
  /**
   * Last observed browser basename, including user renames.
   */
  displayFilename?: string
  /**
   * Last native or queue failure code.
   */
  error?: string
  /**
   * Original negative queue identifier, retained so pending UI actions stay valid.
   */
  queueId?: number
  /**
   * Save-dialog choice captured when the task was queued.
   */
  saveAs?: boolean
  /**
   * Task creation time in milliseconds, retained across queue and native states.
   */
  startedAt?: number
  /**
   * Whether native acceptance was pending when the record was persisted.
   */
  starting?: boolean
  /**
   * Last observed state, including tasks that have not reached the browser yet.
   */
  state?: DownloadState
  /**
   * Last observed expected byte count, or -1 when unknown.
   */
  totalBytes?: number
}

/**
 * Progress and metadata returned to the UI for an extension-owned MP4 task.
 */
export interface DownloadStatus {
  /**
   * Number of bytes received, or zero when the browser record is missing.
   */
  bytesReceived: number
  /**
   * Display filename without directories, including browser or user renames.
   */
  filename: string
  /**
   * Native download identifier, or a negative identifier for work still in the queue.
   */
  id: number
  /**
   * One-based position of the downloaded video within its post.
   */
  mediaIndex: number
  /**
   * Identifier of the post that owns this download.
   */
  postId: string
  /**
   * Task creation time in milliseconds, or zero for legacy records.
   */
  startedAt: number
  /**
   * Normalized transfer state, including paused, cancelled, and missing records.
   */
  state: DownloadState
  /**
   * Expected download size in bytes; negative values mean the size is unknown.
   */
  totalBytes: number
  /**
   * Post author retained for download history search.
   */
  author?: string
  /**
   * Original post creation time, when available.
   */
  createdAt?: string
  /**
   * Native browser error code when the transfer has failed or was cancelled.
   */
  error?: string
  /**
   * Stable video identifier for matching progress after media positions change.
   */
  mediaId?: string
}
