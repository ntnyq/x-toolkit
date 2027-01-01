import {
  createWebExtensionSaver,
  WEB_EXTENSION_SAVE_ERROR_CODE,
  WebExtensionSaveError,
} from 'tinysaver/webext'
import { browser } from '#imports'
import { BlobSaveCancelledError, BlobSaveError } from './blobSaveErrors'
import { resolveSavedFileInfo } from './savedFile'
import type { ObjectUrlAdapter } from 'tinysaver/webext'

/**
 * Native save settings shared by extension pages and background tasks.
 */
export interface BlobSaveOptions {
  /**
   * Suggested filename including any relative directory.
   */
  filename: string
  /**
   * Whether to prompt for a destination. Omit to follow browser preferences.
   */
  saveAs?: boolean
  /**
   * Cancels the native download when supplied by a task.
   */
  signal?: AbortSignal
  /**
   * Creates and releases URLs for workers without native object URL support.
   */
  objectURL?: ObjectUrlAdapter
}

/**
 * Waits for native completion and retains only verified destination metadata.
 * @param file - Encoded file to save.
 * @param options - Destination, cancellation and URL ownership settings.
 * @returns Native ID, confirmed basename and optional archive-relative path.
 * @throws The original abort reason, BlobSaveCancelledError or BlobSaveError.
 */
export async function saveBlob(file: Blob, options: BlobSaveOptions) {
  const { signal, filename, objectURL, saveAs } = options

  signal?.throwIfAborted()

  try {
    const saver = createWebExtensionSaver({
      downloads: browser.downloads,
      objectURL,
    })
    const result = await saver.saveBlob(file, filename, { signal, saveAs })

    return {
      ...resolveSavedFileInfo(filename, result.path),
      id: result.downloadId,
    }
  } catch (error) {
    if (signal?.aborted && error === signal.reason) {
      throw error
    }

    if (
      error instanceof WebExtensionSaveError
      && (error.code === WEB_EXTENSION_SAVE_ERROR_CODE.userCanceled
        || (error.code === WEB_EXTENSION_SAVE_ERROR_CODE.downloadFailed
          && /^(?:user cancell?ed|download cancell?ed)$/i.test(
            error.reason ?? '',
          )))
    ) {
      throw new BlobSaveCancelledError(undefined, { cause: error })
    }

    throw new BlobSaveError('downloadFailed', { cause: error })
  }
}

/**
 * Saves a standalone export with browser defaults. Dismissing the dialog
 * leaves the view unchanged and requires no error notification.
 * @param file - Generated export data.
 * @param filename - Suggested filename including its extension.
 */
export async function saveExport(file: Blob, filename: string) {
  try {
    await saveBlob(file, { filename })
  } catch (error) {
    if (!(error instanceof BlobSaveCancelledError)) {
      throw error
    }
  }
}
