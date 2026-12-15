import { browser } from '#imports'
import { normalizeDownloadBatch } from '~/features/downloads/requests'
import {
  buildFilename,
  validateFilenameTemplate,
} from '~/features/preferences/filename'
import { saveBlob } from '~/utils/download/saveBlob'
import { isRecord } from '~/utils/isRecord'
import { logger } from '~/utils/logger'
import { fetchBestAvailableImage } from './image'
import type { DownloadRequest } from '~/features/downloads/types'

/**
 * Local storage key for GIF download history.
 */
const GIF_HISTORY_KEY = 'gifDownloadHistory'
/**
 * Local storage key for photo and poster download history.
 */
const IMAGE_HISTORY_KEY = 'imageDownloadHistory'
/**
 * Maximum recently saved files retained for duplicate detection.
 */
const MAX_FILE_HISTORY_ENTRIES = 250
/**
 * Logger for recoverable file history failures.
 */
const log = logger.withTag('file-job')

/**
 * File download phase or the number of frames processed by the encoder.
 */
export type FileJobProgress =
  | 'waiting'
  | 'fetching'
  | 'saving'
  | {
      /**
       * Number of frames acknowledged by the encoder so far.
       */
      completed: number
      /**
       * Total number of frames scheduled for this conversion.
       */
      total: number
    }

/**
 * Restores and validates the job associated with this extension tab.
 *
 * @param isImageJob - Whether the tab saves images or converts animations to GIF.
 * @returns The job and its save preferences, or undefined if the background reply is missing or invalid.
 */
export async function readFileJob(isImageJob: boolean) {
  const response: unknown = await browser.runtime.sendMessage({
    type: isImageJob ? 'get-image-job' : 'get-gif-job',
  })

  if (
    !isRecord(response)
    || response['ok'] !== true
    || !isRecord(response['job'])
  ) {
    return
  }

  const { requests, saveAs, filenameTemplate } = response['job']
  const normalizedRequests = normalizeDownloadBatch({
    type: 'download-videos',
    requests,
  })

  if (
    !normalizedRequests?.every(request =>
      isImageJob
        ? request.type === 'download-image'
        : request.kind === 'animated_gif',
    )
    || typeof saveAs !== 'boolean'
    || typeof filenameTemplate !== 'string'
    || validateFilenameTemplate(filenameTemplate)
  ) {
    return
  }

  return {
    requests: normalizedRequests,
    saveAs,
    filenameTemplate,
  }
}

/**
 * Reads the bounded history of files saved by this task type.
 *
 * @returns Stored history records, or an empty list when no history is present.
 */
async function readFileHistory(historyKey: string) {
  const history = (await browser.storage.local.get(historyKey))[historyKey]

  return Array.isArray(history) ? history.filter(isRecord) : []
}

async function convertGif(
  url: string,
  signal: AbortSignal,
  onProgress: (progress: FileJobProgress) => void,
) {
  const { encodeGif } = await import('./encodeGif')

  signal.throwIfAborted()

  return encodeGif(url, signal, (completed, total) =>
    onProgress({ completed, total }),
  )
}

/**
 * Prepares and saves one item after checking this format's native history.
 *
 * @param request - Validated X media source and post metadata.
 * @param settings - Save preferences captured for the job.
 * @param settings.filenameTemplate - Pattern expanded with the saved rendition's metadata.
 * @param settings.saveAs - Whether to prompt for a save location.
 * @param force - Whether the user explicitly confirmed a repeat download.
 * @param signal - Cancels waiting, conversion, or saving.
 * @param onProgress - Receives each phase and the encoder's frame counts.
 * @returns The suggested filename after saving, or a duplicate result while the earlier file still exists.
 */
export async function downloadFileJobItem(
  request: DownloadRequest,
  settings: { filenameTemplate: string; saveAs: boolean },
  force: boolean,
  signal: AbortSignal,
  onProgress: (progress: FileJobProgress) => void,
) {
  onProgress('waiting')

  const isImageJob = request.type === 'download-image'
  const historyKey = isImageJob ? IMAGE_HISTORY_KEY : GIF_HISTORY_KEY
  const lockName = isImageJob ? 'xvd:image-download' : 'xvd:gif-conversion'

  return navigator.locks.request(lockName, { signal }, async () => {
    const legacyKey = `${request.postId}/${request.mediaIndex}`
    const mediaKey = isImageJob
      ? request.url
      : request.mediaId
        ? `gif:${request.mediaId}`
        : legacyKey
    const history = await readFileHistory(historyKey).catch(error => {
      log.warn('Could not read file download history', error)

      return []
    })
    const previous = history.find(
      item =>
        item['key'] === mediaKey || (!isImageJob && item['key'] === legacyKey),
    )

    if (!force && previous && typeof previous['id'] === 'number') {
      const [native] = await browser.downloads.search({ id: previous['id'] })

      if (
        native?.state === 'complete'
        && native.exists
        && native.byExtensionId === browser.runtime.id
        && native.url === previous['url']
      ) {
        return {
          status: 'duplicate',
        } as const
      }
    }

    signal.throwIfAborted()
    onProgress('fetching')
    const output = isImageJob
      ? await fetchBestAvailableImage(request.url, signal)
      : await convertGif(request.url, signal, onProgress)
    const size = 'size' in output ? output.size : undefined
    const filename = buildFilename(
      request,
      settings.filenameTemplate,
      'width' in output ? output : undefined,
      'extension' in output ? output.extension : 'gif',
      size === 'orig' ? 'original' : size,
    )

    onProgress('saving')
    const saved = await saveBlob(output.file, filename, settings.saveAs, signal)

    await browser.storage.local
      .set({
        [historyKey]: [
          { key: mediaKey, ...saved },
          ...history.filter(
            item => item['key'] !== mediaKey && item !== previous,
          ),
        ].slice(0, MAX_FILE_HISTORY_ENTRIES),
      })
      .catch(error => log.warn('Could not record file download', error))

    return {
      status: 'complete',
      filename,
      size,
    } as const
  })
}
