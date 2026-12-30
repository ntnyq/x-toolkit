import * as v from 'valibot'
import { shallowRef } from 'vue'
import { RESUME_MODES } from '~/constants/display'
import { MEDIA_KINDS } from '~/constants/media'
import { requestHistory } from '~/features/browsing-history/utils/client'
import { canResume } from '~/features/browsing/utils/model'
import { ACTIVITY_ACTIONS } from '~/schemas/browsing-history/activity'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { normalizeMediaId } from '~/utils/video/identity'
import { findPosterId, findVideoIndex, isPlaybackSurface } from './native'
import type { PlayerPreferences } from '~/schemas/preference/player'
import type { MediaPost } from '~/types/video'

/**
 * Resolve only ordinary video sources, preserving original gallery positions.
 * @param video - Native player element.
 * @param post - Captured owner of the player.
 * @returns A stable media ID or an unambiguous fallback.
 */
export function findProgressId(video: HTMLVideoElement, post?: MediaPost) {
  if (!post || post.broadcastId || post.relatedBroadcastId) {
    return
  }

  const index =
    findVideoIndex(video, post) ?? (post.media.length === 1 ? 1 : undefined)

  if (!index) {
    return
  }

  const item = post.media[index - 1]

  if (
    !item
    || (item.kind && item.kind !== MEDIA_KINDS.video)
    || item.unavailableReason
  ) {
    return
  }

  const poster = findPosterId(video.poster)
  const id = normalizeMediaId(item.id) ?? findPosterId(item.imageUrl)

  if (poster && id && poster !== id) {
    return
  }

  return id ?? poster ?? `${post.id}-${index}`
}

/**
 * Bind one deliberate viewing session. Autoplay alone never writes progress.
 * @param video - Native media element.
 * @param player - Gesture capture boundary.
 * @param identity - Immutable account and video binding.
 * @param identity.viewerId - Signed-in viewer.
 * @param identity.postId - Owning post.
 * @param identity.id - Stable media key.
 * @param identity.mode - Automatic or prompted recovery.
 * @param signal - Ends capture when the native node is recycled.
 * @returns Reactive notice and one-shot action for the isolated toolbar.
 */
export function bindProgress(
  video: HTMLVideoElement,
  player: HTMLElement,
  identity: {
    viewerId: string
    postId: string
    id: string
    mode: PlayerPreferences['resume']
  },
  signal: AbortSignal,
) {
  const { viewerId, postId, id, mode } = identity
  // Native events can arrive after X has reused the node and before the
  // next shared DOM scan disposes this binding.
  const source = video.src || video.currentSrc
  const current = () =>
    !signal.aborted && source === (video.src || video.currentSrc)
  const notice = shallowRef<{ time: number; ask: boolean }>()
  let hasStarted = false
  let isRestored = false
  let saved: number | null | undefined
  let last = 0
  let lastPosition: number | undefined
  let timer: number | undefined
  let sample: { time: number; duration: number; at: number } | undefined
  const request = { type: HISTORY_MESSAGES.activity, viewerId } as const

  function close() {
    window.clearTimeout(timer)
    notice.value = undefined
  }

  function flush() {
    if (!sample || !isRestored || notice.value?.ask) {
      return
    }

    if (sample.time === lastPosition) {
      sample = undefined

      return
    }

    lastPosition = sample.time
    last = sample.at
    requestHistory(
      {
        ...request,
        operation: { action: ACTIVITY_ACTIONS.save, id, postId, ...sample },
      },
      v.literal(true),
    ).catch(() => undefined)
    sample = undefined
  }

  function capture() {
    if (
      !current()
      || !hasStarted
      || !isRestored
      || notice.value?.ask
      || video.seeking
      || !Number.isFinite(video.duration)
      || video.duration < 30
    ) {
      return
    }

    sample = {
      time: video.ended ? video.duration : video.currentTime,
      duration: video.duration,
      at: Date.now(),
    }

    if (
      sample.at - last >= 5000
      || video.ended
      || video.paused
      || (sample.time >= sample.duration * 0.95
        && (lastPosition ?? 0) < sample.duration * 0.95)
    ) {
      flush()
    }
  }

  function seek(time: number, apply = true) {
    for (let i = 0; i < video.seekable.length; i++) {
      if (video.seekable.start(i) <= time && time <= video.seekable.end(i)) {
        if (apply) {
          video.currentTime = time
        }

        return true
      }
    }

    return false
  }

  function restore() {
    if (
      !current()
      || isRestored
      || !hasStarted
      || video.paused
      || video.readyState < 1
      || !Number.isFinite(video.duration)
      || saved === undefined
    ) {
      return
    }

    if (saved !== null && canResume(saved, video.duration)) {
      if (!seek(saved, mode === RESUME_MODES.auto)) {
        return
      }

      notice.value = { time: saved, ask: mode === RESUME_MODES.ask }
      timer = window.setTimeout(close, mode === RESUME_MODES.ask ? 10000 : 5000)
    }

    isRestored = true
    last = Date.now()
  }

  function start(event: MouseEvent | KeyboardEvent) {
    if (
      hasStarted
      || !current()
      || !video.paused
      || !event.isTrusted
      || event.altKey
      || event.ctrlKey
      || event.metaKey
      || !(event.target instanceof Element)
      || !player.contains(event.target)
      || event.target.closest('x-toolkit-player')
    ) {
      return
    }

    if (
      'key' in event
      && (event.repeat || ![' ', 'Enter', 'k'].includes(event.key))
    ) {
      return
    }

    if (
      (event.target === video && video.controls && !('key' in event))
      || (!isPlaybackSurface(event.target, video)
        && !event.target.closest(
          '[data-testid="playButton"],[data-testid="videoPlayButton"],[data-testid="playPauseButton"],button[aria-label="Play" i],button[aria-label="播放"],button[aria-label="再生"],button[aria-label="재생"]',
        ))
    ) {
      return
    }

    hasStarted = true
    requestHistory(
      { ...request, operation: { action: ACTIVITY_ACTIONS.resume, id } },
      v.nullable(v.number()),
    )
      .then(time => {
        saved = time
        restore()
      })
      .catch(() => {
        isRestored = true
      })
  }

  player.addEventListener('click', start, { capture: true, signal })
  window.addEventListener('keydown', start, { capture: true, signal })

  for (const name of [
    'playing',
    'loadedmetadata',
    'durationchange',
    'progress',
    'canplay',
    'timeupdate',
  ] as const) {
    video.addEventListener(name, restore, { signal })
  }

  for (const name of ['timeupdate', 'pause', 'ended', 'seeked'] as const) {
    video.addEventListener(name, capture, { signal })
  }

  video.addEventListener(
    'seeking',
    () => {
      if (!current()) {
        return
      }

      // A manual seek takes precedence over a pending asynchronous lookup.
      if (hasStarted && !isRestored) {
        isRestored = true
      }

      // Discard the pre-seek sample so teardown cannot restore it later.
      sample = undefined

      if (notice.value?.ask) {
        close()
      }
    },
    { signal },
  )

  function saveCurrentPosition() {
    // A lifecycle event can precede the next timeupdate by several seconds.
    capture()
    flush()
  }

  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        saveCurrentPosition()
      }
    },
    { signal },
  )
  window.addEventListener('pagehide', saveCurrentPosition, { signal })
  signal.addEventListener(
    'abort',
    () => {
      flush()
      close()
    },
    { once: true },
  )

  return {
    notice,
    close,
    apply() {
      const prompt = notice.value

      if (current() && prompt && seek(prompt.ask ? prompt.time : 0)) {
        close()

        if (!prompt.ask) {
          sample = { time: 0, duration: video.duration, at: Date.now() }
          flush()
        }
      }
    },
  }
}
