import { getPlaybackDelta } from '~/features/browsing-history/utils/visibility'
import { PLAYER_GROUP } from '~/features/player/constants'
import { isQuotedContent } from './articleMedia'
import type { ContentScriptContext } from '#imports'

/**
 * Resolves explicit playback gestures, ignoring settings, sliders and native controls.
 *
 * @param event - Captured click or keyboard event before X handles it.
 * @returns The intended video when the gesture can start playback.
 */
export function findPlaybackTarget(event: MouseEvent | KeyboardEvent) {
  const target = event.target

  if (
    !event.isTrusted
    || !(target instanceof Element)
    || event.altKey
    || event.metaKey
    || event.ctrlKey
    || ('key' in event
      && (event.repeat || !['Enter', ' ', 'k'].includes(event.key)))
  ) {
    return
  }

  if (target instanceof HTMLVideoElement) {
    // Native controls retarget all clicks to the video, including volume changes.
    return target.controls && !('key' in event) ? undefined : target
  }

  if (target.closest('input,[role="slider"],[role="menu"],[role="menuitem"]')) {
    return
  }

  const playSelector =
    '[data-testid="playButton"],[data-testid="videoPlayButton"],[data-testid="playPauseButton"]'
  const button = target.closest(`button,[role="button"],${playSelector}`)

  if (
    !button
    || (!button.matches(playSelector)
      && !/^(?:play|播放|再生|재생)$/i.test(
        button.getAttribute('aria-label')?.trim() ?? '',
      ))
  ) {
    return
  }

  return button.closest(PLAYER_GROUP)?.querySelector('video')
}

/**
 * Tracks elapsed foreground playback after a deliberate start on a paused video.
 *
 * @param ctx - Content script lifetime for document listeners.
 * @param getRecorder - Returns a callback for an eligible article and its current exposure.
 * @returns Cleanup methods for recycled articles and changes of account or route.
 */
export function observeManualPlayback(
  ctx: ContentScriptContext,
  getRecorder: (article: Element) => (() => void) | undefined,
) {
  const players = new Map<
    HTMLVideoElement,
    {
      article: Element
      record: () => void
      time: number
      at: number
      total: number
    }
  >()

  function activate(event: MouseEvent | KeyboardEvent) {
    const video = findPlaybackTarget(event)
    const article = video?.closest('article')

    if (!video?.paused || !article || isQuotedContent(video)) {
      return
    }

    const record = getRecorder(article)

    if (record) {
      players.set(video, {
        article,
        record,
        time: video.currentTime,
        at: performance.now(),
        total: 0,
      })
    }
  }

  function sample(event: Event) {
    const video = event.target

    if (!(video instanceof HTMLVideoElement)) {
      return
    }

    const player = players.get(video)

    if (!player) {
      return
    }

    const now = performance.now()

    if (
      !getRecorder(player.article)
      || video.closest('article') !== player.article
      || (event.type === 'pause' && !video.ended)
      // Discard a gesture if no playback starts within two seconds.
      || (!player.total && now - player.at > 2000)
    ) {
      players.delete(video)

      return
    }

    if (!video.seeking && ['timeupdate', 'ended'].includes(event.type)) {
      player.total += getPlaybackDelta(
        video.currentTime - player.time,
        now - player.at,
        video.playbackRate,
      )

      // Short clips may end within one timeupdate interval (250 ms) of their duration.
      if (
        player.total >= 3
        || (video.ended
          && video.duration < 3
          && player.total > 0
          && player.total * video.playbackRate >= video.duration - 0.25)
      ) {
        player.record()
        players.delete(video)
      }
    }

    player.time = video.currentTime
    player.at = now
  }

  ctx.addEventListener(document, 'click', activate, { capture: true })
  // Register before the focused player's window capture handler consumes Space.
  ctx.addEventListener(window, 'keydown', activate, {
    capture: true,
  })

  for (const name of [
    'timeupdate',
    'ended',
    'seeked',
    'seeking',
    'pause',
    'waiting',
    'playing',
  ] as const) {
    ctx.addEventListener(document, name, sample, true)
  }

  return {
    reset(article: Element) {
      for (const [video, state] of players) {
        if (state.article === article) {
          players.delete(video)
        }
      }
    },
    clear: () => players.clear(),
  }
}
