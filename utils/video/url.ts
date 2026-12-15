import { isString } from '@ntnyq/utils'
import { MAX_MEDIA_URL_LENGTH } from '~/constants/video'

/**
 * Validates a video.twimg.com media URL and removes its fragment.
 *
 * @param value - Untrusted media URL, limited to 8192 characters.
 * @param extension - Required file extension; defaults to MP4, with HLS used for detection.
 * @returns The normalized HTTPS URL, or undefined when validation fails.
 */
export function normalizeVideoUrl(
  value: unknown,
  extension: 'mp4' | 'm3u8' = 'mp4',
): string | undefined {
  if (!isString(value) || value.length > MAX_MEDIA_URL_LENGTH) {
    return
  }

  try {
    const url = new URL(value)

    if (
      url.protocol !== 'https:'
      || url.hostname !== 'video.twimg.com'
      || url.username
      || url.password
      || url.port
      || !url.pathname.toLowerCase().endsWith(`.${extension}`)
    ) {
      return
    }

    url.hash = ''

    if (url.href.length <= MAX_MEDIA_URL_LENGTH) {
      return url.href
    }
  } catch {}
}
