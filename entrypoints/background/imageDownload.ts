import { createDeferred, isFunction, isString } from '@ntnyq/utils'
import { browser } from '#imports'
import { IMAGE_PERMISSION } from '~/features/file-jobs/constants'
import { fetchBestAvailableImage } from '~/features/file-jobs/utils/image'
import { buildFilename } from '~/features/preferences/utils/filename'
import { saveBlob, saveBlobUrl } from '~/utils/download/saveBlob'
import type {
  DownloadSaveOptions,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { ByteProgress } from '~/features/file-jobs/types'
import type { BlobSaveOptions } from '~/utils/download/saveBlob'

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

interface BlobClient {
  /**
   * Extension page that owns the object URLs.
   */
  url: string
  /**
   * Transfers a local Blob and the private reply channel.
   *
   * @param blob - Image data for the document to expose as an object URL.
   * @param ports - Message ports transferred for the reply and release signal.
   */
  postMessage: (blob: Blob, ports: MessagePort[]) => void
}

let documentPromise: Promise<BlobClient> | undefined
let closing: Promise<void> | undefined
let users = 0

/**
 * Chrome MV3 workers cannot create object URLs. Reuse one document for concurrent saves.
 */
async function openBlobDocument() {
  await closing
  const url = browser.runtime.getURL('/blob.html')
  const { clients } = globalThis as typeof globalThis & {
    clients: {
      matchAll: (options: {
        includeUncontrolled: boolean
      }) => Promise<BlobClient[]>
    }
  }
  const find = async () =>
    (await clients.matchAll({ includeUncontrolled: true })).find(
      client => client.url === url,
    )

  // Discard orphan URLs if the previous worker stopped during a save.
  if (await find()) {
    await browser.offscreen.closeDocument()
  }

  await browser.offscreen.createDocument({
    url,
    reasons: [browser.offscreen.Reason.BLOBS],
    justification: 'Create temporary object URLs for locally saved images.',
  })
  const client = await find()

  if (!client) {
    throw new Error('downloadFailed')
  }

  return client
}

async function saveImage(file: Blob, options: BlobSaveOptions) {
  if (isFunction(URL.createObjectURL)) {
    return saveBlob(file, options)
  }

  users++
  const { port1, port2 } = new MessageChannel()

  try {
    const client = await (documentPromise ??= openBlobDocument())

    options.signal.throwIfAborted()
    const { promise, resolve, reject } = createDeferred<string>()
    const timeout = setTimeout(
      () => reject(new Error('downloadFailed')),
      10_000,
    )

    port1.addEventListener(
      'message',
      ({ data }: MessageEvent<unknown>) => {
        if (
          isString(data)
          && data.startsWith(`blob:${browser.runtime.getURL('/')}`)
        ) {
          resolve(data)
        } else {
          reject(new Error('downloadFailed'))
        }
      },
      { once: true },
    )
    port1.start()

    let url: string

    try {
      client.postMessage(file, [port2])
      url = await promise
    } finally {
      clearTimeout(timeout)
    }

    return await saveBlobUrl(url, options)
  } finally {
    port1.postMessage('release')
    port1.close()

    if (--users === 0) {
      documentPromise = undefined
      closing = browser.offscreen.closeDocument().catch(() => undefined)
      await closing
    }
  }
}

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

  // Keep the Chrome worker active only while a slow transfer or save dialog is pending.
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

    onSaving()
    const saved = await saveImage(file, {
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
