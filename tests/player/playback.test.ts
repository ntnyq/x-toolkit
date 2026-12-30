import * as v from 'valibot'
import { afterEach, expect, test, vi } from 'vitest'
import { RESUME_MODES } from '~/constants/display'
import { RATE_DIRECTIONS } from '~/features/player/constants'
import { saveFrame } from '../../features/player/utils/frame'
import {
  bindPlayback,
  findNextRate,
  findPlayerKey,
  findSeekTarget,
} from '../../features/player/utils/playback'
import {
  PlayerPreferencesSchema,
  PlayerVolumeSchema,
} from '../../schemas/preference/player'

afterEach(() => {
  vi.useRealTimers()
})

function fixture(duration = 60) {
  const page = Object.assign(new EventTarget(), {
    pictureInPictureElement: null as HTMLVideoElement | null,
    fullscreenElement: null as Pick<Element, 'contains'> | null,
  })

  vi.stubGlobal('document', page)
  const video = new EventTarget() as HTMLVideoElement

  Object.assign(video, {
    volume: 1,
    muted: true,
    playbackRate: 1,
    loop: false,
    readyState: 1,
    duration,
    paused: true,
    isConnected: true,
    pause: vi.fn(),
    ownerDocument: page,
  })
  const preferences = v.parse(PlayerPreferencesSchema, {
    defaultRate: 1.5,
    loopVideo: true,
  })
  const saved = { volume: 0.25, muted: false }
  const remember = vi.fn()
  const session = bindPlayback({
    video,
    player: video,
    preferences: () => preferences,
    volume() {
      return {
        ...saved,
      }
    },
    remember,
  })

  return {
    page,
    video,
    session,
    preferences,
    saved,
    remember,
  }
}

test('defaults to opt-in and recovers each malformed preference independently', () => {
  expect(v.parse(PlayerPreferencesSchema, {})).toEqual({
    enabled: false,
    resume: RESUME_MODES.off,
    defaultRate: 1,
    rememberVolume: true,
    pauseOffscreen: true,
    loopVideo: false,
    showToolsButton: true,
    keyboardShortcuts: true,
  })
  expect(
    v.parse(PlayerPreferencesSchema, {
      enabled: true,
      defaultRate: 5,
      pauseOffscreen: 'false',
    }),
  ).toMatchObject({ enabled: true, defaultRate: 1, pauseOffscreen: true })
  expect(v.is(PlayerVolumeSchema, { volume: 1.01, muted: false })).toBe(false)
})

test('restores muted autoplay without saving script resets or overwriting later user edits', () => {
  const { video, session, saved, remember } = fixture()

  expect(video).toMatchObject({
    volume: 0.25,
    muted: true,
    playbackRate: 1.5,
    loop: true,
  })
  video.volume = 1
  video.dispatchEvent(new Event('volumechange'))
  saved.volume = 0.35
  video.dispatchEvent(new Event('playing'))
  expect(video.volume).toBe(0.35)
  expect(remember).not.toHaveBeenCalled()
  session.unmute()
  expect(video.muted).toBe(false)
  video.volume = 0.6
  video.playbackRate = 2
  session.remember()
  video.dispatchEvent(new Event('playing'))
  video.dispatchEvent(new Event('loadedmetadata'))
  expect(remember).toHaveBeenCalledWith({ volume: 0.6, muted: false })
  expect(video.playbackRate).toBe(2)
  expect(video.volume).toBe(0.6)
  session.dispose()
  expect(video.loop).toBe(false)
})

test('manual adjustments before first play take priority and disabling memory stops saves', () => {
  const { video, session, preferences, remember } = fixture()

  video.volume = 0.55
  session.remember()
  preferences.rememberVolume = false
  session.remember()
  video.dispatchEvent(new Event('playing'))
  expect(video.volume).toBe(0.55)
  expect(remember).toHaveBeenCalledExactlyOnceWith({
    volume: 0.55,
    muted: true,
  })
  session.dispose()
})

test('cancels short excursions and exempts PiP and fullscreen before pausing once', () => {
  vi.useFakeTimers()
  const { page, video, session } = fixture()

  Object.assign(video, { paused: false })
  session.setOutside(true)
  vi.advanceTimersByTime(499)
  session.setOutside(false)
  vi.advanceTimersByTime(500)
  session.setOutside(true)
  page.pictureInPictureElement = video
  video.dispatchEvent(new Event('enterpictureinpicture'))
  vi.advanceTimersByTime(600)
  page.pictureInPictureElement = null
  video.dispatchEvent(new Event('leavepictureinpicture'))
  page.fullscreenElement = { contains: () => true }
  vi.advanceTimersByTime(500)
  expect(video.pause).not.toHaveBeenCalled()
  page.fullscreenElement = null
  page.dispatchEvent(new Event('fullscreenchange'))
  vi.advanceTimersByTime(500)
  expect(video.pause).toHaveBeenCalledOnce()
  session.evaluate()
  session.dispose()
  video.dispatchEvent(new Event('playing'))
  vi.advanceTimersByTime(500)
  expect(video.pause).toHaveBeenCalledOnce()
})

test('guards shortcuts against changed focus, modifiers, composition and repeated toggles', () => {
  const { video, session } = fixture()

  Object.assign(video.ownerDocument, { activeElement: video })
  const key = (options: Partial<KeyboardEvent>) =>
    findPlayerKey(
      {
        key: 'M',
        isTrusted: true,
        composedPath: () => [video],
        ...options,
      } as KeyboardEvent,
      video,
    )

  expect(key({})).toBe('m')
  expect(key({ repeat: true })).toBeUndefined()
  expect(key({ repeat: true, key: 'ArrowUp' })).toBe('arrowup')
  expect(key({ ctrlKey: true })).toBeUndefined()
  expect(key({ isComposing: true })).toBeUndefined()
  expect(key({ composedPath: () => [] })).toBeUndefined()
  Object.assign(video.ownerDocument, { activeElement: null })
  expect(key({})).toBeUndefined()
  session.dispose()
})

test('rate steps and seeks respect non-preset speeds and gaps', () => {
  const { video, session } = fixture()

  Object.assign(video, {
    currentTime: 4,
    seekable: {
      length: 2,
      start: (i: number) => (i ? 10 : 1),
      end: (i: number) => (i ? 20 : 5),
    },
  })
  expect(findSeekTarget(video, 5)).toBe(5)
  expect(findSeekTarget(video, -5)).toBe(1)
  video.currentTime = 6
  expect(findSeekTarget(video, 5)).toBeUndefined()
  expect(findNextRate(1.1, RATE_DIRECTIONS.increase)).toBe(1.25)
  expect(findNextRate(1.1, RATE_DIRECTIONS.decrease)).toBe(1)
  expect(findNextRate(2, RATE_DIRECTIONS.increase)).toBeUndefined()
  session.dispose()
})

test('captures at source dimensions, cleans names and rejects tainted or stale frames', async () => {
  vi.useFakeTimers()
  const { video, session } = fixture()
  const controller = new AbortController()
  const capture = () => saveFrame(video, 'a/b', controller.signal)

  expect(await capture()).toBe('player.noFrame')
  Object.assign(video, {
    readyState: 2,
    videoWidth: 1280,
    videoHeight: 720,
    currentTime: 84.52,
  })
  const link = { dispatchEvent: vi.fn(), download: '', remove: vi.fn() }
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage: vi.fn(),
      }
    },
    toBlob(done: BlobCallback, type: string) {
      expect([canvas.width, canvas.height, type]).toEqual([
        1280,
        720,
        'image/png',
      ])
      done(new Blob())
    },
  }

  vi.stubGlobal('window', {})
  vi.stubGlobal('MouseEvent', Event)
  vi.stubGlobal('document', {
    createElement: (tag: string) => (tag === 'a' ? link : canvas),
  })
  const revoke = vi.spyOn(URL, 'revokeObjectURL')

  const saved = capture()

  await vi.advanceTimersToNextTimerAsync()
  expect(await saved).toBe('player.frame')
  expect(link.download).toBe('X-a_b-00-01-24-520.png')
  vi.advanceTimersByTime(1000)
  expect(revoke).toHaveBeenCalledOnce()
  const pending = capture()

  controller.abort()
  await pending
  canvas.toBlob = () => {
    throw new DOMException('', 'SecurityError')
  }
  expect(await capture()).toBe('player.blocked')
  expect(link.dispatchEvent).toHaveBeenCalledOnce()
  session.dispose()
})

test('tracks the last slider movement even when X captures the pointer outside the player', () => {
  vi.useFakeTimers()
  const { video, page, session, remember } = fixture()

  vi.stubGlobal('Element', EventTarget)
  vi.stubGlobal('PointerEvent', Event)
  Object.assign(video, { closest: () => video })

  function pointer(target: EventTarget, type: string, pointerId = 7) {
    const event = Object.assign(new Event(type), { buttons: 1, pointerId })

    Object.defineProperty(event, 'isTrusted', { value: true })
    target.dispatchEvent(event)
  }

  function adjust(volume: number) {
    video.volume = volume
    video.dispatchEvent(new Event('volumechange'))
  }

  pointer(video, 'pointerdown')
  adjust(0.5)
  vi.advanceTimersByTime(600)
  pointer(page, 'pointermove', 8)
  adjust(0.4)
  expect(remember).toHaveBeenCalledOnce()
  pointer(page, 'pointermove')
  adjust(0.3)
  pointer(page, 'pointerup')
  pointer(page, 'pointermove')
  adjust(1)
  expect(remember).toHaveBeenCalledTimes(2)
  expect(remember).toHaveBeenLastCalledWith({ volume: 0.3, muted: true })
  session.dispose()
})

test('reads the latest mute decision before a preloaded video starts manually', () => {
  const { video, saved, session } = fixture()

  saved.muted = true
  session.unmute()
  expect(video.muted).toBe(true)
  saved.muted = false
  saved.volume = 0.45
  session.unmute()
  expect(video).toMatchObject({ muted: false, volume: 0.45 })
  session.dispose()
})

test('applies defaults once when a stream gains a finite duration and retires them on reuse', () => {
  const { video, session } = fixture(Infinity)

  expect(video).toMatchObject({ playbackRate: 1, loop: false })
  Object.assign(video, { duration: 42 })
  video.dispatchEvent(new Event('durationchange'))
  expect(video).toMatchObject({ playbackRate: 1.5, loop: true })
  session.loop(false)
  video.dispatchEvent(new Event('durationchange'))
  expect(video.loop).toBe(false)
  session.dispose()
  video.dispatchEvent(new Event('durationchange'))
  expect(video).toMatchObject({ playbackRate: 1, loop: false })
})

test('recycling the same element cancels pending pauses and resets per-source adjustments', () => {
  vi.useFakeTimers()
  const { video, session, preferences, remember } = fixture()

  Object.assign(video, { paused: false })
  session.setRate(2)
  session.remember()
  session.setOutside(true)
  session.dispose()
  expect(video).toMatchObject({ playbackRate: 1, loop: false })
  Object.assign(video, { readyState: 0, paused: true })
  const next = bindPlayback({
    video,
    player: video,
    preferences: () => preferences,
    volume() {
      return {
        volume: 0.15,
        muted: false,
      }
    },
    remember,
  })

  Object.assign(video, { readyState: 3, paused: false })
  video.dispatchEvent(new Event('loadedmetadata'))
  video.dispatchEvent(new Event('playing'))
  vi.advanceTimersByTime(600)
  expect(video.pause).not.toHaveBeenCalled()
  expect(video).toMatchObject({ playbackRate: 1.5, muted: true, volume: 0.15 })
  expect(remember).toHaveBeenCalledOnce()
  video.playbackRate = 1.75
  next.dispose()
  expect(video.playbackRate).toBe(1.75)
})

test('opening tools before playback reads the latest volume without overriding a local edit', () => {
  const { session, saved, video, remember } = fixture()

  Object.assign(video, { readyState: 0, volume: 0.65 })
  saved.volume = 0.64
  session.prepareVolume()
  expect(video.volume).toBe(0.64)
  expect(video.muted).toBe(true)
  expect(remember).not.toHaveBeenCalled()
  video.volume = 0.3
  session.remember()
  session.prepareVolume()
  expect(video.volume).toBe(0.3)
  session.dispose()
})

test('refreshes remembered volume on returning to a paused feed video, without changing autoplay mute', () => {
  const { session, video, saved, remember } = fixture()

  video.dispatchEvent(new Event('playing'))
  session.setOutside(true)
  video.dispatchEvent(new Event('pause'))
  saved.volume = 0.42
  session.setOutside(false)
  video.dispatchEvent(new Event('playing'))
  expect(video).toMatchObject({ volume: 0.42, muted: true })
  saved.volume = 0.2
  video.dispatchEvent(new Event('playing'))
  expect(video.volume).toBe(0.42)
  expect(remember).not.toHaveBeenCalled()
  session.dispose()
})
