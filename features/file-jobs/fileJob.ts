import * as v from 'valibot'
import { browser } from '#imports'
import { buildFilename } from '~/features/preferences/filename'
import { FileJobResponseSchema } from '~/schemas/fileJob/request'
import { saveBlob } from '~/utils/download/saveBlob'
import type {
  DownloadRequest,
  DownloadSaveOptions,
} from '~/features/downloads/types'

export type FileJobProgress =
  | 'waiting'
  | 'fetching'
  | 'saving'
  | { completed: number; total: number }

interface FileJobDownloadOptions extends DownloadSaveOptions {
  /**
   * Cancels conversion and saving for this item.
   */
  signal: AbortSignal
  /**
   * Reports phase changes and GIF encoding progress.
   */
  onProgress: (progress: FileJobProgress) => void
}

export async function readFileJob() {
  const response: unknown = await browser.runtime.sendMessage({
    type: 'get-gif-job',
  })
  const result = v.safeParse(FileJobResponseSchema, response)

  if (result.success && result.output.ok) {
    return result.output.job
  }
}

/**
 * The manager admits one GIF encoder at a time across all task tabs.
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
  if (request.type !== 'download-video' || request.kind !== 'animated_gif') {
    throw new Error('invalidRequest')
  }

  const { encodeGif } = await import('./encodeGif')

  signal.throwIfAborted()
  onProgress('fetching')
  const output = await encodeGif(request.url, signal, (completed, total) =>
    onProgress({ completed, total }),
  )
  const filename = buildFilename(request, filenameTemplate, {
    dimensions: output,
    extension: 'gif',
  })

  onProgress('saving')
  const saved = await saveBlob(output.file, {
    filename: directory + filename,
    saveAs,
    signal,
  })

  return {
    status: 'complete',
    savedId: saved?.id,
    bytes: output.file.size,
    filename,
  } as const
}
