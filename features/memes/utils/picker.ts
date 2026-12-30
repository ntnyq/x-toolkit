import * as v from 'valibot'
import { browser } from '#imports'
import { MAX_BYTES, MAX_IMPORT_FILENAME_LENGTH } from '../constants/limits'
import { MEME_MESSAGES } from '../constants/messages'
import { PhotoResultSchema } from './photo'

/**
 * Transfer one selected file privately to the extension's IndexedDB owner.
 * @param file - Local image from a trusted file selection.
 */
export async function importPickerImage(file: File) {
  if (!file.size || file.size > MAX_BYTES) {
    return {
      status: 'limit',
    } as const
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const chunks: string[] = []

  // Bound the argument count for each conversion to a binary string.
  for (let i = 0; i < bytes.length; i += 16384) {
    chunks.push(String.fromCodePoint(...bytes.subarray(i, i + 16384)))
  }

  return v.parse(
    PhotoResultSchema,
    await browser.runtime.sendMessage({
      type: MEME_MESSAGES.import,
      name: file.name.slice(-MAX_IMPORT_FILENAME_LENGTH),
      data: btoa(chunks.join('')),
    }),
  )
}

/**
 * Decode a JSON-safe rendition in the content script, keeping its bytes out of page attributes.
 * @param hash - Selected local image.
 * @param original - Request the original only after explicit selection.
 */
export async function readRendition(hash: string, original: boolean) {
  const response: unknown = await browser.runtime.sendMessage({
    type: MEME_MESSAGES.read,
    hash,
    original,
  })

  if (
    !response
    || typeof response !== 'object'
    || !('mime' in response)
    || typeof response.mime !== 'string'
    || !/^image\/(?:png|jpeg|webp|gif)$/.test(response.mime)
    || !('data' in response)
    || typeof response.data !== 'string'
  ) {
    throw new Error('Invalid rendition')
  }

  const bytes = Uint8Array.from(
    atob(response.data),
    char => char.codePointAt(0) ?? 0,
  )

  return new File([bytes], `meme.${response.mime.slice(6)}`, {
    type: response.mime,
  })
}

/**
 * Download a local original only on an explicit fallback action.
 * @param file - Selected image, including the validated MIME type.
 */
export function downloadMeme(file: File) {
  const link = document.createElement('a')

  link.href = URL.createObjectURL(file)
  link.download = file.name
  link.click()
  // Keep the URL alive for ten seconds while the browser starts the download.
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
