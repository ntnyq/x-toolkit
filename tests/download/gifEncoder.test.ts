import { decodeGifFrames, readGifInfo } from '@ntnyq/gifkit/decode'
import { createDeferred, noop } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { encodeGif } from '../../features/file-jobs/utils/gif/encodeGif'
import { stubGlobals } from '../helpers/globals'
import type { GifEncoderRequest } from '../../features/file-jobs/types'

test('encodes successive video frames as an opaque looping GIF with their original timing', async () => {
  const worker = new EventTarget()
  const postMessage = vi.fn<(message: Blob | null) => void>()

  stubGlobals({ self: Object.assign(worker, { postMessage }) })
  await import('../../features/file-jobs/utils/gif/encode.worker')

  const frames = [
    { pixels: Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 0, 255), delay: 80 },
    { pixels: Uint8ClampedArray.of(0, 0, 255, 255, 0, 0, 0, 0), delay: 90 },
  ]

  for (const frame of frames) {
    worker.dispatchEvent(
      new MessageEvent<GifEncoderRequest>('message', {
        data: { type: 'frame', width: 2, height: 1, ...frame },
      }),
    )
  }

  expect(postMessage.mock.calls).toStrictEqual([[null], [null]])

  worker.dispatchEvent(
    new MessageEvent<GifEncoderRequest>('message', {
      data: { type: 'finish' },
    }),
  )
  const blob = postMessage.mock.lastCall?.[0]

  expect.assert(blob instanceof Blob)
  expect(blob.type).toBe('image/gif')

  const bytes = new Uint8Array(await blob.arrayBuffer())
  const info = readGifInfo(bytes)

  expect(info).toMatchObject({ width: 2, height: 1, loop: 0 })
  expect(info.frames.map(frame => frame.delayMs)).toStrictEqual([80, 90])
  expect(
    Array.from(decodeGifFrames(bytes), frame => [...frame.pixels]),
  ).toStrictEqual([
    [255, 0, 0, 255, 0, 0, 0, 255],
    [0, 0, 255, 255, 0, 0, 0, 255],
  ])
})

test('aborting GIF decoding releases media listeners and the source URL', async () => {
  const controller = new AbortController()
  const started = createDeferred<void>()
  const video = Object.assign(new EventTarget(), {
    src: '',
    removeAttribute: vi.fn(),
    load: vi.fn(),
  })

  const remove = vi.spyOn(video, 'removeEventListener')
  const revoke = vi.spyOn(URL, 'revokeObjectURL')

  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('video'))
  stubGlobals({
    document: {
      createElement() {
        started.resolve()

        return video
      },
    },
  })

  const pending = encodeGif(
    'https://video.twimg.com/video.mp4',
    controller.signal,
    noop,
  )

  await started.promise
  controller.abort()
  await expect(pending).rejects.toBe(controller.signal.reason)
  expect(remove).toHaveBeenCalledWith('loadeddata', expect.any(Function))
  expect(remove).toHaveBeenCalledWith('error', expect.any(Function))
  expect(video.removeAttribute).toHaveBeenCalledWith('src')
  expect(revoke).toHaveBeenCalledWith(video.src)
})
