import { afterEach, expect, test, vi } from 'vitest'
import { RESUME_MODES } from '~/constants/display'
import { bindProgress } from '~/features/player/utils/progress'

const send = vi.hoisted(() => vi.fn())

vi.mock('#imports', () => ({
  browser: { runtime: { sendMessage: send } },
}))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function setup(mode: typeof RESUME_MODES.auto | typeof RESUME_MODES.ask) {
  vi.useFakeTimers()
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), { setTimeout, clearTimeout }),
  )
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal(
    'Element',
    class extends EventTarget {
      closest() {
        return null
      }
      contains() {
        return true
      }
    },
  )
  const video = Object.assign(new Element(), {
    paused: false,
    seeking: false,
    readyState: 1,
    duration: 90,
    currentTime: 0,
    seekable: { length: 0, start: () => 0, end: () => 90 },
  }) as unknown as HTMLVideoElement
  const controller = new AbortController()

  send.mockResolvedValue(26)
  const listener = vi.spyOn(video, 'addEventListener')
  const progress = bindProgress(
    video,
    video,
    { viewerId: '1', postId: '2', id: '3', mode },
    controller.signal,
  )
  const click = listener.mock.calls.find(
    ([type]) => type === 'click',
  )?.[1] as EventListener

  return {
    video,
    controller,
    progress,
    click(target: Element) {
      return click({ target, isTrusted: true } as unknown as Event)
    },
    start() {
      Object.assign(video, { paused: true })
      click({ target: video, isTrusted: true } as unknown as Event)
      Object.assign(video, { paused: false })
    },
  }
}

test('ignores autoplay, waits for a seekable position and restores only once', async () => {
  const { video, progress, start, controller } = setup(RESUME_MODES.auto)

  video.dispatchEvent(new Event('timeupdate'))
  expect(send).not.toHaveBeenCalled()
  start()
  await vi.advanceTimersByTimeAsync(0)
  expect(video.currentTime).toBe(0)
  Object.assign(video.seekable, { length: 1 })
  video.dispatchEvent(new Event('progress'))
  expect(video.currentTime).toBe(26)
  expect(progress.notice.value?.ask).toBe(false)
  video.currentTime = 32
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.currentTime).toBe(32)
  expect(send).toHaveBeenCalledTimes(1)
  controller.abort()
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: expect.objectContaining({ action: 'save', time: 32 }),
    }),
  )
  expect(progress.notice.value).toBeUndefined()
})
test('keeps stored progress intact until the user responds to the resume prompt', async () => {
  const { video, progress, start, controller } = setup(RESUME_MODES.ask)

  Object.assign(video.seekable, { length: 1 })
  start()
  await vi.advanceTimersByTimeAsync(6000)
  video.dispatchEvent(new Event('timeupdate'))
  expect(send).toHaveBeenCalledTimes(1)
  expect(video.currentTime).toBe(0)
  expect(progress.notice.value?.ask).toBe(true)
  progress.apply()
  expect(video.currentTime).toBe(26)
  controller.abort()
})

test('samples the latest playback position on pagehide between timeupdates', async () => {
  const { video, start, controller } = setup(RESUME_MODES.auto)

  Object.assign(video.seekable, { length: 1 })
  start()
  await vi.advanceTimersByTimeAsync(0)
  video.currentTime = 31
  window.dispatchEvent(new Event('pagehide'))
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: expect.objectContaining({ action: 'save', time: 31 }),
    }),
  )
  controller.abort()
  expect(send).toHaveBeenCalledTimes(2)
})

test('ignores preview pauses and volume sliders before a deliberate play', () => {
  const { video, click, controller } = setup(RESUME_MODES.auto)

  click(video)
  Object.assign(video, { paused: true })
  const slider: Element = Object.assign(new Element(), {
    closest(selector: string) {
      return selector.includes('[role="slider"]') ? slider : null
    },
    matches: () => false,
  })

  click(slider)
  expect(send).not.toHaveBeenCalled()
  controller.abort()
})

test('keeps a recycled video from overwriting the previous source before cleanup', async () => {
  const { video, start, controller } = setup(RESUME_MODES.auto)

  Object.assign(video.seekable, { length: 1 })
  start()
  await vi.advanceTimersByTimeAsync(0)
  video.currentTime = 30
  video.dispatchEvent(new Event('timeupdate'))
  Object.assign(video, { src: 'blob:next', currentTime: 0, paused: true })
  video.dispatchEvent(new Event('pause'))
  controller.abort()
  expect(send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: expect.objectContaining({ action: 'save', time: 30 }),
    }),
  )
})
