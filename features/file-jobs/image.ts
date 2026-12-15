import { convertToBytes, TIME_UNITS } from '@ntnyq/utils'
import { IMAGE_SIZES, normalizeImageUrl } from '~/utils/video/images'
import { readBoundedBlob } from './readBlob'
import type { ByteProgress } from './readBlob'

export const IMAGE_PERMISSION = { origins: ['https://pbs.twimg.com/*'] }

/**
 * Bound memory per background image download.
 */
const MAX_IMAGE_BYTES = convertToBytes(32, 'MB')

/**
 * Only accept the raster formats served by the post image endpoints.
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
