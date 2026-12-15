import type { InferOutput } from 'valibot'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { DownloadActionSchema } from '~/schemas/download/action'
import type { DownloadRecordSchema } from '~/schemas/download/record'
import type {
  DownloadRequestSchema,
  HlsDownloadRequestSchema,
  ImageDownloadRequestSchema,
  VideoDownloadRequestSchema,
} from '~/schemas/download/request'
import type { EnqueueResultSchema } from '~/schemas/download/response'
import type {
  DownloadStateSchema,
  DownloadStatusSchema,
} from '~/schemas/download/status'
import type { HISTORY_TYPES } from '../constants'

/**
 * File naming and destination settings shared by image, GIF, and replay tasks.
 */
export interface DownloadSaveOptions extends Pick<
  DownloadPreferences,
  'filenameTemplate' | 'saveAs'
> {
  /**
   * Relative directory prefix including the trailing slash.
   * @default ''
   */
  directory?: string
}

/**
 * Operation requested for a browser download or queue entry.
 */
export type DownloadAction = InferOutput<typeof DownloadActionSchema>

/**
 * Transfer state of a browser download or queue entry.
 */
export type DownloadState = InferOutput<typeof DownloadStateSchema>

/**
 * Validated request to fetch one source rendition for a post's media item.
 */
export type VideoDownloadRequest = InferOutput<
  typeof VideoDownloadRequestSchema
>

/**
 * HLS video identity and quality selection resolved without a playlist URL.
 */
export type HlsDownloadRequest = InferOutput<typeof HlsDownloadRequestSchema>

/**
 * Photos and posters are fetched and saved as local files in the background.
 */
export type ImageDownloadRequest = InferOutput<
  typeof ImageDownloadRequestSchema
>

/**
 * A selectable download submitted by a trusted extension surface.
 */
export type DownloadRequest = InferOutput<typeof DownloadRequestSchema>

/**
 * Acceptance or failure reported by the video download manager.
 */
export type EnqueueResult = InferOutput<typeof EnqueueResultSchema>

/**
 * Persisted extension-owned task used to reconcile the queue with native download history.
 */
export type DownloadRecord = InferOutput<typeof DownloadRecordSchema>

/**
 * Progress and metadata returned to the UI for an extension-owned task.
 */
export type DownloadStatus = InferOutput<typeof DownloadStatusSchema>

/**
 * Media category used by history filters, with HLS grouped under video.
 */
export type HistoryType = (typeof HISTORY_TYPES)[number]
