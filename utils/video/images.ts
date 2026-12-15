import { MAX_MEDIA_URL_LENGTH } from '../../constants/video'

/**
 * X image renditions in descending order of preference.
 */
export const IMAGE_SIZES = [
  'orig',
  '4096x4096',
  'large',
  'medium',
  'small',
] as const

/**
 * Accept only post images and player thumbnails. Rebuild the URL so incoming
 * size, tracking parameters and fragments never reach the image downloader.
 */
export function normalizeImageUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_MEDIA_URL_LENGTH) {
    return
  }

  try {
    const url = new URL(value)

    if (
      url.origin !== 'https://pbs.twimg.com'
      || url.username
      || url.password
    ) {
      return
    }

    const match =
      /^(\/(?:media|tweet_video_thumb|(?:ext_tw_video_thumb|amplify_video_thumb)\/\d{1,25}\/(?:pu\/)?img)\/[\w-]{1,200})(?:\.(jpe?g|png|webp|gif))?(?::\w+)?$/i.exec(
        url.pathname,
      )

    if (!match) {
      return
    }

    const format = (match[2] ?? url.searchParams.get('format'))?.toLowerCase()

    if (!format || !/^(?:jpe?g|png|webp|gif)$/.test(format)) {
      return
    }

    return `https://pbs.twimg.com${match[1]}?format=${format === 'jpeg' ? 'jpg' : format}&name=orig`
  } catch {}
}
