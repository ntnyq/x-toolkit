import * as v from 'valibot'
import { browser } from '#imports'
import { buildFilename } from '~/features/preferences/filename'
import { FileJobResponseSchema } from '~/schemas/fileJob/request'
import { saveBlob } from '~/utils/download/saveBlob'
import type { DownloadRequest } from '~/features/downloads/types'
import type { FileJobSchema } from '~/schemas/fileJob/request'

export type FileJobProgress =
  | 'waiting'
  | 'fetching'
  | 'saving'
  | { completed: number; total: number }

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
  settings: Pick<
    v.InferOutput<typeof FileJobSchema>,
    'filenameTemplate' | 'saveAs'
  >,
  signal: AbortSignal,
  onProgress: (progress: FileJobProgress) => void,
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
  const filename = buildFilename(
    request,
    settings.filenameTemplate,
    output,
    'gif',
  )

  onProgress('saving')
  await saveBlob(output.file, filename, settings.saveAs, signal)

  return {
    status: 'complete',
    bytes: output.file.size,
    filename,
  } as const
}
