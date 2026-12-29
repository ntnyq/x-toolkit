/**
 * Available operations for a mounted player, bound to its current source.
 */
export interface PlayerActions {
  /**
   * Change the native floating window state.
   */
  pip?: (event: Event) => Promise<void>
  /**
   * Whether the next action closes an existing floating window.
   */
  floating: boolean
  /**
   * Save an available, unprotected video frame.
   */
  frame?: (event: Event) => Promise<void>
  /**
   * Download only the identified gallery entry.
   */
  video?: (event: Event) => Promise<void>
  /**
   * Post owning the verified gallery entry.
   */
  postId?: string
  /**
   * Submit the matched cover through the existing image flow.
   */
  poster?: () => Promise<void>
  /**
   * Next playback preset for a finite video.
   */
  rate?: number
  /**
   * Apply the displayed preset to this source only.
   */
  changeRate: () => void
}

/**
 * Player tools remove their binding on source replacement or unmount.
 */
export const playerActions = new Map<HTMLVideoElement, () => PlayerActions>()

/**
 * Prefer keyboard focus and PiP, then a unique playing or sole visible video.
 * @returns A source-bound reader that cannot switch targets during a search.
 */
export function findPlayerActions() {
  const visible = [...playerActions.keys()].filter(video => {
    if (!video.isConnected) {
      return false
    }

    if (video === document.pictureInPictureElement) {
      return true
    }

    const box = video.getBoundingClientRect()

    return (
      box.width > 0
      && box.height > 0
      && box.bottom > 0
      && box.right > 0
      && box.top < innerHeight
      && box.left < innerWidth
      && getComputedStyle(video).visibility === 'visible'
    )
  })
  const playing = visible.filter(video => !video.paused && !video.ended)
  const target =
    visible.find(video => video === document.activeElement)
    ?? visible.find(video => video === document.pictureInPictureElement)
    ?? (playing.length === 1
      ? playing[0]
      : visible.length === 1
        ? visible[0]
        : undefined)

  if (!target) {
    return
  }

  const read = playerActions.get(target)
  const source = target.currentSrc || target.src
  const poster = target.poster

  return () =>
    target.isConnected
    && playerActions.get(target) === read
    && (target.currentSrc || target.src) === source
    && target.poster === poster
      ? read?.()
      : undefined
}
