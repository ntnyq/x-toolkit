import type { InferOutput } from 'valibot'
import type { DownloadActionSchema } from '~/schemas/download/action'
import type { DownloadRecordSchema } from '~/schemas/download/record'
import type {
  DownloadRequestSchema,
  ImageDownloadRequestSchema,
  VideoDownloadRequestSchema,
} from '~/schemas/download/request'
import type { EnqueueResultSchema } from '~/schemas/download/response'
import type {
  DownloadStateSchema,
  DownloadStatusSchema,
} from '~/schemas/download/status'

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
 * Photos and posters are fetched and saved as local files in a task tab.
 */
export type ImageDownloadRequest = InferOutput<
  typeof ImageDownloadRequestSchema
>

/**
 * A selectable download submitted by a trusted extension surface.
 */
export type DownloadRequest = InferOutput<typeof DownloadRequestSchema>

/**
 * Acceptance or failure reported by the native MP4 download manager.
 */
export type EnqueueResult = InferOutput<typeof EnqueueResultSchema>

/**
 * Persisted extension-owned MP4 task used to reconcile the queue with native download history.
 */
export type DownloadRecord = InferOutput<typeof DownloadRecordSchema>

/**
 * Progress and metadata returned to the UI for an extension-owned MP4 task.
 */
export type DownloadStatus = InferOutput<typeof DownloadStatusSchema>
