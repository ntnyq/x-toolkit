import { createDeferred, isArray, isFunction, isString } from '@ntnyq/utils'
import { browser } from '#imports'
import { isRecord } from '~/utils/isRecord'
import type { ObjectUrlAdapter } from 'tinysaver/webext'

/**
 * Extension client receiving Blobs over a private channel.
 */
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

/**
 * All active saves share one document, including during startup.
 */
let documentPromise: Promise<BlobClient> | undefined
/**
 * The next document must wait for the previous close operation.
 */
let closing: Promise<void> | undefined
/**
 * Number of pending URL requests and live URLs.
 */
let users = 0

/**
 * Only close a document that this worker successfully created.
 */
let ownsDocument = false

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
  ownsDocument = true
  const client = await findBlobClient(url)

  if (!client) {
    throw new Error('downloadFailed')
  }

  return client
}

/**
 * Creates a single-use adapter whose port stays open until native termination.
 * @param signal - Cancels pending URL creation before submission to the browser.
 * @returns A private URL channel sharing the worker's offscreen document.
 */
export function createOffscreenBlobAdapter(
  signal: AbortSignal,
): ObjectUrlAdapter {
  let port: MessagePort | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  // An abort can reject the save before downloads.download returns its ID.
  // Only creation failures and tinysaver's revoke callback release this port.
  function release() {
    if (!port) {
      return
    }

    clearInterval(timer)
    port.postMessage('release')
    port.close()
    port = undefined

    if (--users === 0) {
      documentPromise = undefined

      if (ownsDocument) {
        ownsDocument = false
        closing = browser.offscreen.closeDocument().catch(() => undefined)
      }
    }
  }

  return {
    async createObjectURL(file) {
      const { port1, port2 } = new MessageChannel()

      port = port1
      users++

      // Keep the worker alive while native cancellation still needs the ID.
      if (import.meta.env.CHROME) {
        timer = setInterval(() => browser.runtime.getPlatformInfo(), 25_000)
      }

      try {
        const client = await (documentPromise ??= openBlobDocument())

        signal.throwIfAborted()
        const { promise, resolve, reject } = createDeferred<string>()
        const abort = () => reject(signal.reason)
        // Bound the wait if the document disappears before replying.
        const timeout = setTimeout(
          () => reject(new Error('downloadFailed')),
          10_000,
        )

        try {
          signal.addEventListener('abort', abort, { once: true })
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
          client.postMessage(file, [port2])

          return await promise
        } finally {
          clearTimeout(timeout)
          signal.removeEventListener('abort', abort)
        }
      } catch (error) {
        release()

        throw error
      }
    },
    revokeObjectURL: release,
  }
}
