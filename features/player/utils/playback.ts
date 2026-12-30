import { PLAYER_RATES } from '~/schemas/preference/player'
import { RATE_DIRECTIONS } from '../constants'
import type {
  PlayerPreferences,
  PlayerVolume,
} from '~/schemas/preference/player'
import type { RateDirection } from '../constants'

/**
 * Maximum delay in milliseconds for a native gesture to trigger volumechange.
 */
const VOLUME_GESTURE_MS = 500

/**
 * Inputs shared by the page's video bindings.
 */
interface PlaybackOptions {
  /**
   * Current video, including blob-backed media.
   */
  video: HTMLVideoElement
  /**
   * Native player containing the volume controls.
   */
  player: HTMLElement
  /**
   * Live settings, consulted again on each user gesture.
   */
  preferences: () => PlayerPreferences
  /**
   * Last explicit volume selection, if any.
   */
  volume: () => PlayerVolume | undefined
  /**
   * Persists user adjustments only.
   */
  remember: (value: PlayerVolume) => void
}

/**
 * Owns one media lifetime, including the optional second volume restore.
 * @param options - Element, native controls and local preferences.
 * @returns Audio, loop and visibility controls with idempotent disposal.
 */
export function bindPlayback(options: PlaybackOptions) {
  const { video, player, preferences } = options
  const controller = new AbortController()
  const { signal } = controller
  const originalLoop = video.loop
  let hasChangedLoop = false
  let isAudioInitialized = false
  let originalRate: number | undefined
  let appliedRate: number | undefined
  let isAdjusted = false
  let hasStarted = !video.paused && video.readyState >= 3
  let gestureUntil = 0
  let drag: AbortController | undefined
  let isOutside = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function restore() {
    const saved = options.volume()

    if (!preferences().rememberVolume || !saved || isAdjusted) {
      return
    }

    video.volume = saved.volume

    // Never unmute an autoplaying video without a deliberate playback gesture.
    if (saved.muted) {
      video.muted = true
    }
  }

  function loop(value: boolean) {
    hasChangedLoop = true
    video.loop = value
  }

  /**
   * Track the extension's last rate so disposal preserves subsequent native edits.
   * @param value - Default or manually selected speed for this source.
   */
  function setRate(value: number) {
    originalRate ??= video.playbackRate
    video.playbackRate = value
    appliedRate = value
  }

  function initialize() {
    if (video.readyState < 1) {
      return
    }

    if (!isAudioInitialized) {
      isAudioInitialized = true
      restore()
    }

    // MediaSource can report an infinite duration until the playlist resolves.
    if (appliedRate === undefined && Number.isFinite(video.duration)) {
      setRate(preferences().defaultRate)

      if (preferences().loopVideo) {
        loop(true)
      }
    }
  }

  function remember() {
    isAdjusted = true

    if (preferences().rememberVolume) {
      options.remember({ volume: video.volume, muted: video.muted })
    }
  }

  /**
   * X renders a custom slider and may capture the pointer outside its thumb.
   * Renew attribution only for actual movement of the initiating pointer.
   * @param pointerId - Trusted pointer that pressed the native volume control.
   */
  function trackVolumeDrag(pointerId: number) {
    drag?.abort()
    const controller = new AbortController()

    drag = controller
    const options = { capture: true, signal: controller.signal }

    function track(event: PointerEvent) {
      if (!event.isTrusted || event.pointerId !== pointerId) {
        return
      }

      if (event.type === 'pointermove' && event.buttons) {
        gestureUntil = performance.now() + VOLUME_GESTURE_MS
      } else {
        controller.abort()
      }
    }

    document.addEventListener('pointermove', track, options)
    document.addEventListener('pointerup', track, options)
    document.addEventListener('pointercancel', track, options)
  }

  function gesture(event: Event) {
    if (!event.isTrusted || !(event.target instanceof Element)) {
      return
    }

    if (
      event.target.closest(
        '[data-testid="muteButton"],[data-testid="unmuteButton"],[data-testid="volumeSlider"],[data-testid="volumeControl"],[aria-label*="volume" i],[aria-label*="mute" i],[aria-label*="音量"],[aria-label*="静音"],[aria-label*="靜音"],[aria-label*="ミュート"],[aria-label*="음량"],[aria-label*="음소거"]',
      )
    ) {
      if (event.type === 'pointerdown' && event instanceof PointerEvent) {
        trackVolumeDrag(event.pointerId)
      }

      // X can dispatch volumechange asynchronously after a native adjustment.
      gestureUntil = performance.now() + VOLUME_GESTURE_MS
    } else if (
      event.type === 'click'
      && video.paused
      && !video.controls
      && (event.target === video
        || event.target.closest(
          '[data-testid="playButton"],[data-testid="videoPlayButton"],[data-testid="playPauseButton"]',
        ))
    ) {
      unmute()
    }
  }

  function unmute() {
    const saved = options.volume()

    if (!isAdjusted && preferences().rememberVolume && saved?.muted === false) {
      video.volume = saved.volume
      video.muted = false
    }
  }

  function eligible() {
    return (
      !signal.aborted
      && isOutside
      && preferences().pauseOffscreen
      && video.isConnected
      && !video.paused
      && !video.ended
      && document.pictureInPictureElement !== video
      && !document.fullscreenElement?.contains(video)
    )
  }

  function evaluate() {
    // X can pause a row before or after the visibility callback. Only rearm
    // volume restoration after both events, never on buffering or an in-view pause.
    if (
      isOutside
      && video.paused
      && document.pictureInPictureElement !== video
    ) {
      hasStarted = false
      isAdjusted = false
    }

    if (!eligible()) {
      clearTimeout(timer)
      timer = undefined
    } else if (timer === undefined) {
      // Ignore short scroll excursions and recheck PiP and fullscreen at expiry.
      timer = setTimeout(() => {
        timer = undefined

        if (eligible()) {
          video.pause()
        }
      }, 500)
    }
  }

  for (const name of ['pointerdown', 'click', 'keydown', 'input']) {
    player.addEventListener(name, gesture, { capture: true, signal })
  }

  video.addEventListener(
    'volumechange',
    () => {
      if (performance.now() < gestureUntil) {
        gestureUntil = 0
        remember()
      }
    },
    { signal },
  )
  video.addEventListener('durationchange', initialize, { signal })
  video.addEventListener('loadedmetadata', initialize, { signal })
  video.addEventListener(
    'playing',
    () => {
      if (!hasStarted) {
        hasStarted = true
        // A preloaded neighbor may have been discovered before the last adjustment.
        restore()
      }

      evaluate()
    },
    { signal },
  )

  for (const name of [
    'pause',
    'enterpictureinpicture',
    'leavepictureinpicture',
  ]) {
    video.addEventListener(name, evaluate, { signal })
  }

  document.addEventListener('fullscreenchange', evaluate, { signal })
  initialize()

  return {
    loop,
    setRate,
    /**
     * Sync a preloaded video's controls before the first playback event.
     */
    prepareVolume() {
      if (!hasStarted) {
        restore()
      }
    },
    remember,
    unmute,
    evaluate,
    setOutside(value: boolean) {
      isOutside = value
      evaluate()
    },
    dispose() {
      controller.abort()
      drag?.abort()
      clearTimeout(timer)

      if (originalRate !== undefined && video.playbackRate === appliedRate) {
        video.playbackRate = originalRate
      }

      if (hasChangedLoop) {
        video.loop = originalLoop
      }
    },
  }
}

/**
 * Selects a single seekable interval so arrow keys never jump across a gap.
 * @param video - Focused media element.
 * @param delta - Signed offset in seconds.
 * @returns Clamped target or undefined while no interval is available.
 */
export function findSeekTarget(video: HTMLVideoElement, delta: number) {
  const { seekable, currentTime } = video

  for (let i = 0; i < seekable.length; i++) {
    const start = seekable.start(i)
    const end = seekable.end(i)

    if (currentTime >= start && currentTime <= end) {
      return Math.max(start, Math.min(end, currentTime + delta))
    }
  }
}

/**
 * Accept only direct video focus and allow repeats for incremental actions.
 * @param event - Keyboard event reaching the video.
 * @param video - Bound media element.
 * @returns Normalized key for a supported gesture.
 */
export function findPlayerKey(event: KeyboardEvent, video: HTMLVideoElement) {
  if (
    !event.isTrusted
    || event.defaultPrevented
    || event.isComposing
    || event.ctrlKey
    || event.altKey
    || event.metaKey
    || event.shiftKey
    || event.composedPath()[0] !== video
    || video.ownerDocument.activeElement !== video
    || video.isContentEditable
  ) {
    return
  }

  const key = event.key.toLowerCase()

  if (
    event.repeat
    && !['arrowleft', 'arrowright', 'arrowup', 'arrowdown', '[', ']'].includes(
      key,
    )
  ) {
    return
  }

  return key
}

/**
 * Steps from arbitrary native playback rates to the next available preset.
 * @param rate - Current playback rate.
 * @param direction - Move to a higher or lower preset.
 * @returns The nearest preset in that direction, or undefined at the boundary.
 */
export function findNextRate(rate: number, direction: RateDirection) {
  return direction === RATE_DIRECTIONS.increase
    ? PLAYER_RATES.find(value => value > rate)
    : PLAYER_RATES.findLast(value => value < rate)
}
