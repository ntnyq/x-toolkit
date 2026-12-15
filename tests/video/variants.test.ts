import { expect, test } from 'vitest'
import {
  normalizeVariants,
  selectPreferredVariant,
} from '../../utils/video/variants'

/**
 * Creates a raw video-version fixture with dimensions embedded in its URL.
 *
 * @param size - Width and height segment, such as 1280x720.
 * @param bitrate - Optional bitrate in bits per second, defaulting to unknown.
 * @returns A raw version object for normalization and quality-selection tests.
 */
function variant(size: string, bitrate = 0) {
  return {
    url: `https://video.twimg.com/ext_tw_video/1/pu/vid/${size}/video.mp4`,
    bitrate,
  }
}

/**
 * Renditions spanning 360p to 2160p for testing quality caps and fallback selection.
 */
const variants = normalizeVariants([
  variant('3840x2160', 8000000),
  variant('1920x1080', 4000000),
  variant('1280x720', 2000000),
  variant('640x360', 300000),
])

test('selects highest, capped and smallest versions deterministically', () => {
  expect(selectPreferredVariant(variants, 'highest')?.height).toBe(2160)
  expect(selectPreferredVariant(variants, '1080p')?.height).toBe(1080)
  expect(selectPreferredVariant(variants, '720p')?.height).toBe(720)
  expect(selectPreferredVariant(variants, 'smallest')?.height).toBe(360)
  expect(selectPreferredVariant([], 'highest')).toBeUndefined()
})

test('uses portrait short edge, lower fallback, and smallest when all exceed cap', () => {
  const portrait = normalizeVariants([
    variant('1080x1920'),
    variant('720x1280'),
    variant('360x640'),
  ])

  expect(selectPreferredVariant(portrait, '720p')?.width).toBe(720)
  expect(
    selectPreferredVariant(
      variants.filter(item => item.height !== 1080),
      '1080p',
    )?.height,
  ).toBe(720)
  expect(selectPreferredVariant(variants.slice(0, 2), '720p')?.height).toBe(
    1080,
  )
})

test('ignores unknown dimensions when choosing a small known version', () => {
  expect(
    selectPreferredVariant(
      normalizeVariants([
        ...variants,
        { url: 'https://video.twimg.com/video.mp4' },
      ]),
      'smallest',
    )?.height,
  ).toBe(360)
})

test('smallest quality preserves tied order without changing the input variants', () => {
  const input = normalizeVariants([
    variant('640x360', 300000),
    variant('1920x1080', 300000),
  ])
  const original = structuredClone(input)

  expect(selectPreferredVariant(input, 'smallest')?.height).toBe(1080)
  expect(input).toStrictEqual(original)
})
