import { Zip, ZipPassThrough } from 'fflate'

/**
 * Neutral names sort in reading order, even for threads over 99 pages.
 * @param index - Zero-based page number.
 * @param count - Total pages in this export.
 * @returns A PNG filename without post or author identifiers.
 */
export function buildFilename(index: number, count: number) {
  return count === 1
    ? 'post-card.png'
    : `post-card-${String(index + 1).padStart(Math.max(2, String(count).length), '0')}.png`
}

/**
 * Reject null encodings before passing the image to the clipboard or saver.
 * @param canvas - Rendered page at output resolution.
 * @returns A PNG blob or a rejected promise on encoding failure.
 */
export function encodePng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))),
      'image/png',
    ),
  )
}

/**
 * Reuse a single scratch canvas across pages. PNG data is already compressed.
 * @param count - Number of pages to encode.
 * @param draw - Paint one page onto the reusable surface.
 * @param signal - Abort when the draft changes or closes.
 * @returns ZIP data ready for local download.
 */
export async function createArchive(
  count: number,
  draw: (canvas: HTMLCanvasElement, index: number) => void,
  signal: AbortSignal,
) {
  // Keep ZIP assembly in the content script. Firefox restricts access to
  // TransformStream callbacks across the extension and page compartments.
  const parts: BlobPart[] = []
  const zip = new Zip((error, data) => {
    if (error) {
      throw error
    }

    parts.push(data)
  })
  const canvas = document.createElement('canvas')

  for (let index = 0; index < count; index++) {
    signal.throwIfAborted()
    draw(canvas, index)
    const blob = await encodePng(canvas)
    const bytes = new Uint8Array(await blob.arrayBuffer())

    signal.throwIfAborted()
    const entry = new ZipPassThrough(buildFilename(index, count))

    zip.add(entry)
    entry.push(bytes, true)
  }

  zip.end()

  return new Blob(parts, { type: 'application/zip' })
}
