import { isFunction } from '@ntnyq/utils'
import { browser } from '#imports'
import { IMAGE_PERMISSION } from '~/features/file-jobs/constants'
import { fetchBestAvailableImage } from '~/features/file-jobs/utils/image'
import { buildFilename } from '~/features/preferences/utils/filename'
import { saveBlob } from '~/utils/download/saveBlob'
import { createOffscreenBlobAdapter } from './offscreenBlob'
import type {
  DownloadSaveOptions,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { ByteProgress } from '~/features/file-jobs/types'

interface ImageDownloadOptions extends DownloadSaveOptions {
  /**
   * Cancels both the image transfer and the browser save.
   */
  signal: AbortSignal
  /**
   * Called just before the browser starts saving the image.
   */
  onSaving: () => void
  /**
   * Reports bytes received while fetching the image.
   */
  onProgress: ByteProgress
}

/**
 * Fetches the best available image and waits for the native save.
 * @param request - Validated image request.
 * @param options - Destination, progress callbacks and cancellation signal.
 * @param options.filenameTemplate - Pattern for the requested filename.
 * @param options.saveAs - Whether to prompt for a destination.
 * @param options.directory - Optional relative directory prefix.
 * @param options.signal - Cancels transfer or saving.
 * @param options.onSaving - Marks the transition to native saving.
 * @param options.onProgress - Reports fetched bytes.
 * @returns Saved file metadata and the selected image size.
 */
export async function downloadImage(
  request: ImageDownloadRequest,
  {
    filenameTemplate,
    saveAs,
    directory = '',
    signal,
    onSaving,
    onProgress,
  }: ImageDownloadOptions,
) {
  if (!(await browser.permissions.contains(IMAGE_PERMISSION))) {
    throw new Error('imagePermissionDenied')
  }

  // Keep the Chrome worker active only during the image transfer.
  const timer = import.meta.env.CHROME
    ? setInterval(() => browser.runtime.getPlatformInfo(), 25_000)
    : undefined

  try {
    const { file, size, extension } = await fetchBestAvailableImage(
      request.url,
      signal,
      onProgress,
    )

    signal.throwIfAborted()
    const filename = buildFilename(request, filenameTemplate, {
      extension,
      imageSize: size === 'orig' ? 'original' : size,
    })

    // The offscreen adapter owns worker keepalive through native termination.
    clearInterval(timer)
    onSaving()
    const saved = await saveBlob(file, {
      objectURL: isFunction(URL.createObjectURL)
        ? undefined
        : createOffscreenBlobAdapter(signal),
      filename: directory + filename,
      saveAs,
      signal,
    })

    return {
      filename: saved?.filename ?? filename,
      ...(saved?.savedPath ? { savedPath: saved.savedPath } : {}),
      ...(saved ? { savedId: saved.id } : {}),
      bytes: file.size,
      size,
    }
  } finally {
    clearInterval(timer)
  }
}
