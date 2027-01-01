import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { DEFAULT_FILENAME_TEMPLATE } from '~/features/preferences/constants/filename'
import {
  BlobSaveCancelledError,
  BlobSaveError,
} from '~/utils/download/blobSaveErrors'
import type {
  DownloadRecord,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { TaskUpdate } from '~/schemas/download/task'
import type { DownloadManagerPorts } from './types'

/**
 * Fetch and save outside the queue lock. The caller checks ownership before committing.
 * @param files - Browser file adapter for this queue.
 * @param record - Queue entry receiving transient progress only.
 * @param request - Validated photo or poster source.
 * @param signal - Cancellation shared by network and save operations.
 * @returns Terminal update and the image size selected by the server.
 */
export async function transferImage(
  files: NonNullable<DownloadManagerPorts['files']>,
  record: DownloadRecord,
  request: ImageDownloadRequest,
  signal: AbortSignal,
) {
  let update: TaskUpdate
  let size: DownloadRecord['imageSize']

  try {
    const result = await files.downloadImage(request, {
      filenameTemplate: record.filenameTemplate ?? DEFAULT_FILENAME_TEMPLATE,
      saveAs: record.saveAs ?? false,
      directory: record.directory,
      signal,
      onSaving() {
        if (!signal.aborted) {
          record.progress = { phase: DOWNLOAD_PHASES.saving }
        }
      },
      onProgress(received, total) {
        if (!signal.aborted) {
          record.bytesReceived = received
          record.totalBytes = total
        }
      },
    })

    size = result.size
    update = {
      state: DOWNLOAD_STATES.complete,
      filename: result.filename,
      savedId: result.savedId,
      savedPath: result.savedPath,
      bytes: result.bytes,
    }
  } catch (error) {
    update =
      error instanceof BlobSaveCancelledError || signal.aborted
        ? { state: DOWNLOAD_STATES.cancelled }
        : {
            state: DOWNLOAD_STATES.interrupted,
            error:
              error instanceof BlobSaveError
                ? 'imageSaveFailed'
                : error instanceof Error
                    && error.message === 'imagePermissionDenied'
                  ? error.message
                  : 'imageFailed',
          }
  }

  return {
    update,
    size,
  }
}
