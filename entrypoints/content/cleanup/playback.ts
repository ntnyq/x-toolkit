import { findPlaybackTarget } from '../manualPlayback'
import type { ContentScriptContext } from '#imports'

/**
 * Track deliberate starts independently of history recording and player tools.
 * @param isHidden - Checks the active cleanup containers before pausing playback.
 * @param ctx - Content lifetime, omitted in DOM-only scans.
 * @returns A pause operation for newly hidden or recycled rows.
 */
export function createPlaybackGuard(
  isHidden: (element: Element) => boolean,
  ctx?: ContentScriptContext,
) {
  const manual = new WeakMap<HTMLVideoElement, string>()

  /**
   * @param event - Trusted gesture before X starts the selected source.
   */
  function remember(event: MouseEvent | KeyboardEvent) {
    const video = findPlaybackTarget(event)

    if (video?.paused) {
      manual.set(video, video.currentSrc || video.src)
    }
  }

  /**
   * @param event - Pause or source replacement ending the manual session.
   */
  function forget(event: Event) {
    if (event.target instanceof HTMLVideoElement) {
      manual.delete(event.target)
    }
  }

  ctx?.addEventListener(document, 'click', remember, { capture: true })
  ctx?.addEventListener(window, 'keydown', remember, { capture: true })
  ctx?.addEventListener(document, 'pause', forget, true)
  ctx?.addEventListener(document, 'emptied', forget, true)

  /**
   * @param video - Playback inside a hidden module.
   */
  function pause(video: HTMLVideoElement) {
    if (
      !video.paused
      && !video.ended
      && document.pictureInPictureElement !== video
      && (!manual.has(video)
        || manual.get(video) !== (video.currentSrc || video.src))
    ) {
      video.pause()
    }
  }

  // Autoplay may start after a scan. Recheck a floating player when it returns.
  for (const name of ['play', 'leavepictureinpicture'] as const) {
    ctx?.addEventListener(
      document,
      name,
      event => {
        const video = event.target

        if (video instanceof HTMLVideoElement && isHidden(video)) {
          pause(video)
        }
      },
      true,
    )
  }

  return {
    /**
     * @param row - Newly hidden container, possibly reused by X.
     */
    pauseHidden(row: Element) {
      for (const video of row.querySelectorAll('video')) {
        pause(video)
      }
    },
  }
}
