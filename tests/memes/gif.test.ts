import { encodeGif } from '@ntnyq/gifkit'
import { expect, test } from 'vitest'
import { inspectGif } from '~/features/memes/utils/gif'
import { detectImage, prepareImage } from '~/features/memes/utils/images'
import { getPhotoUrl } from '~/features/memes/utils/photo'

function makeGif(count = 2) {
  return new Uint8Array(
    encodeGif(
      Array.from({ length: count }, (_, i) => ({
        indices: new Uint8Array(4).fill(i % 2),
        delayMs: 100 + i * 10,
      })),
      {
        width: 2,
        height: 2,
        loop: 0,
        globalPalette: { colors: Uint8Array.of(255, 0, 0, 0, 0, 255) },
      },
    ),
  )
}

test('verifies GIF versions and distinguishes post photos from video posters', async () => {
  const gif = makeGif()

  expect(detectImage(gif.buffer)).toBe('image/gif')
  expect(await inspectGif(gif.buffer)).toBe(2)
  gif[4] = 55
  expect(detectImage(gif.buffer)).toBe('image/gif')
  expect(await inspectGif(gif.buffer)).toBe(2)
  gif[4] = 56
  expect(detectImage(gif.buffer)).toBeUndefined()
  expect(getPhotoUrl('https://pbs.twimg.com/media/sample.gif')).toBe(
    'https://pbs.twimg.com/media/sample?format=gif&name=orig',
  )
  expect(
    getPhotoUrl('https://pbs.twimg.com/tweet_video_thumb/sample.gif'),
  ).toBeUndefined()
})

test('rejects a truncated stream and a damaged second frame before thumbnail decoding', async () => {
  const gif = makeGif()

  expect(await inspectGif(gif.slice(0, -1).buffer)).toBe('invalid')
  gif[gif.length - 4] = 255
  expect(await prepareImage(new Blob([gif]))).toEqual({ status: 'invalid' })
})

test('bounds frame count, canvas and cumulative GIF playback work', async () => {
  expect(await inspectGif(makeGif(350).buffer)).toBe(350)
  expect(await inspectGif(makeGif(351).buffer)).toBe('limit')
  const gif = makeGif(10)
  const view = new DataView(gif.buffer)

  view.setUint16(6, 4000, true)
  view.setUint16(8, 4000, true)
  expect(await inspectGif(gif.buffer)).toBe('limit')
  view.setUint16(6, 5000, true)
  expect(await inspectGif(gif.buffer)).toBe('limit')
})
