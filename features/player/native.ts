import { normalizeMediaId } from '~/utils/video/identity'
import { normalizeImageUrl } from '~/utils/video/images'
import type { MediaPost } from '~/types/video'

/**
 * Public X players use a press-control group in the redesigned layout.
 */
export const PLAYER_GROUP =
  '[data-testid="videoPlayer"],[role="group"][data-press-control]'

/**
 * Extracts a stable X video identifier across poster sizes and formats.
 * @param poster - Untrusted DOM poster or captured thumbnail.
 * @returns Decimal video ID for supported X video thumbnails.
 */
export function findPosterId(poster?: string) {
  const image = normalizeImageUrl(poster)

  return image?.match(
    /^https:\/\/pbs\.twimg\.com\/(?:amplify_video|ext_tw_video)_thumb\/(\d+)\//,
  )?.[1]
}

/**
 * Resolve only an unambiguous source or poster, retaining original gallery indices.
 * @param video - Element belonging to the post.
 * @param post - Captured post, absent for unverified or quoted content.
 * @returns One-based index when the captured video is unique.
 */
export function findVideoIndex(
  video: Pick<HTMLVideoElement, 'currentSrc' | 'src' | 'poster'>,
  post?: MediaPost,
) {
  const src = video.currentSrc || video.src
  const posterId = src.startsWith('blob:')
    ? findPosterId(video.poster)
    : undefined
  const matches = post?.media.flatMap((item, index) => {
    if (
      item.kind === 'animated_gif'
      || item.kind === 'photo'
      || item.unavailableReason !== undefined
    ) {
      return []
    }

    const matchesSource = src.startsWith('blob:')
      ? posterId
        && posterId
          === (normalizeMediaId(item.id) ?? findPosterId(item.imageUrl))
      : item.variants.some(variant => variant.url === src)

    return matchesSource ? [index + 1] : []
  })

  return matches?.length === 1 ? matches[0] : undefined
}

/**
 * X covers the video with a transparent play surface. Leave ordinary controls
 * and their keyboard focus alone, including the visible play/pause button.
 * @param target - Original click target inside the native player.
 * @param video - Video whose focus may change.
 */
export function isPlaybackSurface(target: Element, video: HTMLVideoElement) {
  if (target === video) {
    return true
  }

  if (
    target.matches('button[aria-hidden="true"][tabindex="-1"][aria-label]')
    && target.closest(PLAYER_GROUP)?.contains(video)
  ) {
    const box = target.getBoundingClientRect()
    const frame = video.getBoundingClientRect()

    return box.width >= frame.width - 1 && box.height >= frame.height - 1
  }

  return !target.closest(
    'button,a,input,select,textarea,[contenteditable],[role="slider"],[role="menu"],[role="button"],x-toolkit-player',
  )
}

/**
 * Some players disable the standard API and expose X's own floating player.
 * Delegate only to a uniquely identified control within this video's group.
 * @param video - Media element receiving the user gesture.
 */
export function findPictureInPictureButton(video: HTMLVideoElement) {
  const group = video.closest(PLAYER_GROUP)

  if (!group || group.querySelectorAll('video').length !== 1) {
    return
  }

  const buttons = group.querySelectorAll<HTMLButtonElement>(
    'button[aria-label]:enabled:not([aria-disabled="true"])',
  )

  const matches = [...buttons].filter(
    button =>
      button.querySelector('svg[data-icon="icon-window-dock"]')
      || /^(?:picture[ -]in[ -]picture|画中画|子母畫面|ピクチャーインピクチャー|화면 속 화면)$/i.test(
        button.getAttribute('aria-label')?.trim() ?? '',
      ),
  )

  return matches.length === 1 ? matches[0] : undefined
}
