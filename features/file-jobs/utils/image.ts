import { convertToBytes, TIME_UNITS } from '@ntnyq/utils'
import { IMAGE_SIZES, normalizeImageUrl } from '~/utils/video/images'
import { readBoundedBlob } from './readBlob'
import type { ByteProgress } from '../types'

/**
 * Bound memory per background image download.
 */
const MAX_IMAGE_BYTES = convertToBytes(32, 'MB')

/**
 * Only accept the raster formats served by the post image endpoints.
 *
 * @param mimeType - Media type reported by the image response.
 */
function getImageExtension(
  mimeType: string,
): 'jpg' | 'png' | 'webp' | 'gif' | undefined {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
  }
}

/**
 * Try smaller sizes only when a rendition is missing. Do not follow redirects,
 * retry access failures, send cookies or re-encode the image.
 *
 * @param source - Photo or poster URL normalized before requesting any size.
 * @param signal - Cancels all attempts for this image.
 * @param onProgress - Reports byte counts for the accepted rendition.
 * @returns The image blob, extension and actual rendition size.
 */
export async function fetchBestAvailableImage(
  source: string,
  signal: AbortSignal,
  onProgress?: ByteProgress,
) {
  const originalUrl = normalizeImageUrl(source)

  if (!originalUrl) {
    throw new Error('Invalid image URL')
  }

  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  const timeout = setTimeout(() => controller.abort(), TIME_UNITS.MINUTE)

  signal.addEventListener('abort', abort, { once: true })

  try {
    signal.throwIfAborted()

    return await fetchFirstAvailableRendition(
      new URL(originalUrl),
      controller.signal,
      onProgress,
    )
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    controller.abort()
  }
}

/**
 * Stop at the first available size and choose the extension from its MIME type.
 *
 * @param url - Normalized image URL whose size parameter changes on each attempt.
 * @param signal - Cancels pending requests and response reads.
 * @param onProgress - Reports received and expected bytes for the selected size.
 */
async function fetchFirstAvailableRendition(
  url: URL,
  signal: AbortSignal,
  onProgress?: ByteProgress,
) {
  for (const size of IMAGE_SIZES) {
    signal.throwIfAborted()
    url.searchParams.set('name', size)
    const response = await fetch(url.href, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    })

    // Only a missing or unsupported size permits trying a smaller rendition.
    if (response.status === 404 || response.status === 400) {
      await response.body?.cancel()
      continue
    }

    const mimeType =
      response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
      ?? ''
    const extension = getImageExtension(mimeType)

    if (!response.ok || !extension) {
      await response.body?.cancel()

      throw new Error(`Unexpected image response: ${response.status}`)
    }

    const file = await readBoundedBlob(
      response,
      mimeType,
      MAX_IMAGE_BYTES,
      onProgress,
    )

    return {
      file,
      extension,
      size,
    }
  }

  throw new Error('No image rendition available')
}
