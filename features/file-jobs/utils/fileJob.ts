import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_PHASES } from '~/features/downloads/constants'
import { buildFilename } from '~/features/preferences/utils/filename'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { FileJobResponseSchema } from '~/schemas/fileJob/request'
import { saveBlob } from '~/utils/download/saveBlob'
import { FILE_JOB_STATES } from '../constants'
import type { DownloadRequest, DownloadSaveOptions } from '~/features/downloads'
import type { FileJobProgress } from '../types'

/**
 * Save preferences and lifecycle hooks for one GIF conversion.
 */
interface FileJobDownloadOptions extends DownloadSaveOptions {
  /**
   * Cancels conversion and saving for this item.
   */
  signal: AbortSignal
  /**
   * Reports phase changes and GIF encoding progress.
   *
   * @param progress - Current conversion phase or completed and total frame counts.
   */
  onProgress: (progress: FileJobProgress) => void
}

/**
 * Requests the session job assigned to the current converter tab.
 *
 * @returns The validated job, or undefined for a rejected or malformed reply.
 */
export async function readFileJob(pageId: string) {
  const response: unknown = await browser.runtime.sendMessage({
    type: FILE_JOB_MESSAGES.getGifJob,
    pageId,
  })
  const result = v.safeParse(FileJobResponseSchema, response)

  if (result.success && result.output.ok) {
    return result.output.job
  }
}

/**
 * The manager admits one GIF encoder at a time across all task tabs.
 *
 * @param request - Animation backed by a validated MP4 source.
 * @param options - Destination, cancellation and progress callbacks.
 * @param options.filenameTemplate - Pattern expanded using the encoded dimensions.
 * @param options.saveAs - Whether to prompt for the output destination.
 * @param options.directory - Optional archive directory including the trailing slash.
 * @param options.signal - Cancels conversion or saving.
 * @param options.onProgress - Receives phase changes and frame counts.
 * @returns Saved filename, encoded byte count and optional browser download ID.
 */
export async function downloadFileJobItem(
  request: DownloadRequest,
  {
    filenameTemplate,
    saveAs,
    directory = '',
    signal,
    onProgress,
  }: FileJobDownloadOptions,
) {
  if (
    request.type !== DOWNLOAD_MESSAGES.downloadVideo
    || request.kind !== MEDIA_KINDS.animatedGif
  ) {
    throw new Error('invalidRequest')
  }

  const { encodeGif } = await import('./gif/encodeGif')

  signal.throwIfAborted()
  onProgress(DOWNLOAD_PHASES.fetching)
  const output = await encodeGif(request.url, signal, (completed, total) =>
    onProgress({ completed, total }),
  )
  const filename = buildFilename(request, filenameTemplate, {
    dimensions: output,
    extension: 'gif',
  })

  onProgress(DOWNLOAD_PHASES.saving)
  const saved = await saveBlob(output.file, {
    filename: directory + filename,
    saveAs,
    signal,
  })

  return {
    status: FILE_JOB_STATES.complete,
    savedId: saved?.id,
    bytes: output.file.size,
    filename: saved?.filename ?? filename,
    ...(saved?.savedPath ? { savedPath: saved.savedPath } : {}),
  } as const
}
