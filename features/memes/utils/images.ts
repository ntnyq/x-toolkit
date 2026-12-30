import { MAX_BYTES, MAX_MEME_NAME_LENGTH } from '../constants/limits'
import { inspectGif } from './gif'
import { buildTerms, insertMeme } from './library'

/**
 * A 16 megapixel RGBA bitmap needs about 64 MB.
 */
const MAX_PIXELS = 16_000_000

/**
 * Validate file signatures and reject animated PNG and WebP containers.
 * @param buffer - Original file bytes.
 */
export function detectImage(buffer: ArrayBuffer) {
  const data = new DataView(buffer)

  if (buffer.byteLength < 12) {
    return
  }

  const magic = data.getUint32(0)

  // GIF87a and GIF89a share the first four signature bytes.
  if (magic === 0x47494638 && [0x3761, 0x3961].includes(data.getUint16(4))) {
    return 'image/gif'
  }

  if (magic >>> 8 === 0xffd8ff) {
    return 'image/jpeg'
  }

  const isPng = magic === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a

  if (!isPng && (magic !== 0x52494646 || data.getUint32(8) !== 0x57454250)) {
    return
  }

  // PNG uses big-endian length/type pairs, RIFF uses padded little-endian chunks.
  let offset = isPng ? 8 : 12

  while (offset + 8 <= buffer.byteLength) {
    const type = data.getUint32(offset + (isPng ? 4 : 0))
    const length = data.getUint32(offset + (isPng ? 0 : 4), !isPng)

    offset += length + (isPng ? 12 : 8 + (length % 2))

    if (offset > buffer.byteLength) {
      return
    }

    if (isPng) {
      if (type === 0x6163544c) {
        return
      } // acTL

      if (type === 0x49444154) {
        return 'image/png'
      } // IDAT
    } else {
      if (type === 0x414e494d || type === 0x414e4d46) {
        return
      } // ANIM or ANMF

      if (type === 0x56503820 || type === 0x5650384c) {
        return 'image/webp'
      } // VP8 or VP8L
    }
  }
}

/**
 * Decode one image at a time and release bitmap memory before processing the next.
 * @param file - Local file selected, dropped or pasted by the user.
 */
export async function importImage(file: File) {
  return (await storeImage(file)).status
}

/**
 * Store images from either the library or an authenticated extension message.
 * @param file - Original bytes.
 * @param postId - Source post only for explicitly collected photos.
 */
export async function storeImage(file: File, postId?: string) {
  const prepared = await prepareImage(file)

  if (prepared.status) {
    return prepared
  }

  const { original, thumbnail, hash, width, height, gifFrames } = prepared
  const name =
    file.name
      .replace(/\.[^.]+$/, '')
      .trim()
      .slice(0, MAX_MEME_NAME_LENGTH) || hash.slice(0, 8)
  const inserted = await insertMeme({
    original,
    thumbnail,
    item: {
      hash,
      gifFrames,
      postId,
      name,
      width,
      height,
      bytes: original.size + thumbnail.size,
      pinned: false,
      groups: [],
      tags: [],
      created: Date.now(),
      terms: buildTerms(name, []),
    },
  })

  return {
    status: inserted ? 'added' : 'duplicate',
    hash,
  } as const
}

/**
 * Validate and rebuild renditions without writing to IndexedDB during ZIP preview.
 * @param file - Untrusted bytes, including extracted archive entries.
 */
export async function prepareImage(file: Blob) {
  if (!file.size || file.size > MAX_BYTES) {
    return {
      status: 'limit',
    } as const
  }

  const bytes = await file.arrayBuffer()
  const mime = detectImage(bytes)

  if (!mime) {
    return {
      status: 'invalid',
    } as const
  }

  const gifFrames = mime === 'image/gif' ? await inspectGif(bytes) : undefined

  if (typeof gifFrames === 'string') {
    return {
      status: gifFrames,
    } as const
  }

  const original = new Blob([bytes], { type: mime })
  const bitmap = await createImageBitmap(original).catch(() => undefined)

  if (!bitmap) {
    return {
      status: 'invalid',
    } as const
  }

  try {
    const { width, height } = bitmap

    if (width * height > MAX_PIXELS) {
      return {
        status: 'limit',
      } as const
    }

    const scale = Math.min(1, 256 / Math.max(width, height))

    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
    )
    const ctx = canvas.getContext('2d')

    if (!ctx) {
      throw new Error('Canvas unavailable')
    }

    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const thumbnail = await canvas.convertToBlob({
      type: 'image/webp',
      quality: 0.85,
    })
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const hash = Array.from(digest, byte =>
      byte.toString(16).padStart(2, '0'),
    ).join('')

    return {
      original,
      thumbnail,
      gifFrames,
      hash,
      width,
      height,
    }
  } finally {
    bitmap.close()
  }
}
