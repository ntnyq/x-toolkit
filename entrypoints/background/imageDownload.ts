import { createDeferred, isArray, isFunction, isString } from '@ntnyq/utils'
import { browser } from '#imports'
import { IMAGE_PERMISSION } from '~/features/file-jobs/constants'
import { fetchBestAvailableImage } from '~/features/file-jobs/utils/image'
import { buildFilename } from '~/features/preferences/utils/filename'
import { saveBlob, saveBlobUrl } from '~/utils/download/saveBlob'
import { isRecord } from '~/utils/isRecord'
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
 * Finds the extension document that can receive a Blob from the service worker.
 *
 * @param url - Exact extension URL of the offscreen document.
 * @returns The matching client, or undefined while the document is absent.
 * @throws When the worker cannot enumerate clients.
 */
async function findBlobClient(url: string) {
  const clients: unknown = Reflect.get(globalThis, 'clients')

  if (!isRecord(clients) || !isFunction(clients['matchAll'])) {
    throw new Error('downloadFailed')
  }

  const matches: unknown = await clients['matchAll']({
    includeUncontrolled: true,
  })

  if (!isArray(matches)) {
    throw new Error('downloadFailed')
  }

  return matches.find(
    (client): client is BlobClient =>
      isRecord(client)
      && client['url'] === url
      && isFunction(client['postMessage']),
  )
}

/**
 * Chrome MV3 workers cannot create object URLs. Reuse one document for concurrent saves.
 *
 * @returns The client shared by the active image saves.
 * @throws When the offscreen document cannot be created or reached.
 */
async function openBlobDocument() {
  await closing
  const url = browser.runtime.getURL('/blob.html')

  // Discard orphan URLs if the previous worker stopped during a save.
  if (await findBlobClient(url)) {
    await browser.offscreen.closeDocument()
  }

  await browser.offscreen.createDocument({
    url,
    reasons: [browser.offscreen.Reason.BLOBS],
    justification: 'Create temporary object URLs for locally saved images.',
  })
  const client = await findBlobClient(url)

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
