import { createDeferred } from '@ntnyq/utils'
import { browser } from '#imports'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { BlobSaveCancelledError, BlobSaveError } from './blobSaveErrors'
import { resolveSavedFileInfo } from './savedFile'

/**
 * Browser settings for saving a Blob or an existing Blob URL.
 */
export interface BlobSaveOptions {
  /**
   * Suggested filename including any relative directory.
   */
  filename: string
  /**
   * Whether to ask the user where to save the file.
   */
  saveAs: boolean
  /**
   * Cancels the native download.
   */
  signal: AbortSignal
}

/**
 * Saves a Blob through the browser and holds its Blob URL until the download settles.
 *
 * @param file - Encoded file to save.
 * @param options - Suggested filename, save prompt, and cancellation signal.
 * @returns The native ID, source URL and confirmed file details. The URL is revoked before the promise settles.
 * @throws The original abort reason if the signal cancels the save.
 * @throws {BlobSaveCancelledError} When the user cancels via the browser.
 * @throws {BlobSaveError} When the browser cannot start or complete the download.
 */
export async function saveBlob(file: Blob, options: BlobSaveOptions) {
  const url = URL.createObjectURL(file)

  try {
    return await saveBlobUrl(url, options)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Saves a file from a caller-owned Blob URL and waits for the native download to finish.
 *
 * @param url - Local Blob URL to keep valid until this promise settles, then release.
 * @param options - Suggested filename, save prompt, and cancellation signal.
 * @returns The native ID, supplied URL and confirmed file details.
 * @throws The original abort reason if the signal cancels the save.
 * @throws {BlobSaveCancelledError} When the browser reports user cancellation.
 * @throws {BlobSaveError} When the browser cannot start, track, or finish the download.
 */
export async function saveBlobUrl(url: string, options: BlobSaveOptions) {
  const { filename, saveAs, signal } = options

  signal.throwIfAborted()

  let downloadId: number

  try {
    downloadId = await browser.downloads.download({
      url,
      filename,
      saveAs,
      conflictAction: 'uniquify',
    })
  } catch (error) {
    if (error instanceof Error && /USER_CANCELED|cancel/i.test(error.message)) {
      throw new BlobSaveCancelledError()
    }

    throw new BlobSaveError()
  }

  const { promise, resolve, reject } = createDeferred<string | undefined>()

  /**
   * Settles the save when the browser reports a terminal download state.
   *
   * @param state - Download state from an event or a status lookup.
   * @param error - Browser interruption code, if available.
   * @param actual - Final native path if supplied by the completed lookup.
   */
  function check(state?: string, error?: string, actual?: string) {
    if (state === DOWNLOAD_STATES.complete) {
      resolve(actual)
    } else if (state === DOWNLOAD_STATES.interrupted) {
      reject(
        error === 'USER_CANCELED'
          ? new BlobSaveCancelledError()
          : new BlobSaveError(),
      )
    }
  }

  const onChanged: Parameters<
    typeof browser.downloads.onChanged.addListener
  >[0] = delta => {
    if (delta.id === downloadId) {
      check(delta.state?.current, delta.error?.current)
    }
  }
  const onErased: Parameters<
    typeof browser.downloads.onErased.addListener
  >[0] = erasedId => {
    if (erasedId === downloadId) {
      reject(new BlobSaveError())
    }
  }

  const readState = () =>
    browser.downloads
      .search({ id: downloadId })
      .then(([item]) => {
        if (item) {
          check(item.state, item.error, item.filename)
        } else {
          reject(new BlobSaveError())
        }
      })
      .catch(() => reject(new BlobSaveError()))

  const cancel = () => {
    // The download may have completed before the browser received the cancellation.
    browser.downloads
      .cancel(downloadId)
      .then(() => reject(signal.reason))
      .catch(readState)
  }

  try {
    browser.downloads.onChanged.addListener(onChanged)
    browser.downloads.onErased.addListener(onErased)
    signal.addEventListener('abort', cancel, { once: true })

    if (signal.aborted) {
      cancel()
    }

    // A small file can finish before the browser returns its native ID.
    readState()
    // Completion events often omit the final filename. A lost receipt must
    // not trigger a second save of a file the browser already completed.
    const actual =
      (await promise)
      ?? (await browser.downloads
        .search({ id: downloadId })
        .then(([item]) =>
          item?.state === DOWNLOAD_STATES.complete ? item.filename : undefined,
        )
        .catch(() => undefined))

    return {
      ...resolveSavedFileInfo(filename, actual),
      id: downloadId,
      url,
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    browser.downloads.onChanged.removeListener(onChanged)
    browser.downloads.onErased.removeListener(onErased)
  }
}
