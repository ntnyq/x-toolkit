import { afterEach, expect, test, vi } from 'vitest'
import { loadAvatars } from '~/features/interaction-circle/utils/avatars'
import { getCircleLayout } from '~/features/interaction-circle/utils/layout'
import {
  drawCircle,
  getPreviewSize,
} from '~/features/interaction-circle/utils/render'

afterEach(() => vi.unstubAllGlobals())

test.each([0, 1, 2, 8, 50, 200, 500, 1000])(
  'places %i peers without overlap, clipping or rank inversion',
  count => {
    for (const caption of [true, false]) {
      const points = getCircleLayout(count, caption)

      expect(points).toHaveLength(count + 1)
      expect(points[0]?.x).toBe(0.5)
      let clearance = 1
      let orbit = 0

      for (const [index, point] of points.entries()) {
        const { x, y, radius } = point
        const distance = Math.hypot(x - 0.5, y - points[0]!.y)

        expect(distance + 1e-10).toBeGreaterThanOrEqual(orbit)
        orbit = distance
        expect(radius).toBeLessThanOrEqual(points[index - 1]?.radius ?? 1)
        clearance = Math.min(
          clearance,
          x - radius,
          y - radius,
          1 - x - radius,
          (caption ? 0.87 : 1) - y - radius,
        )

        for (let i = 0; i < index; i++) {
          const other = points[i]!

          clearance = Math.min(
            clearance,
            Math.hypot(x - other.x, y - other.y) - radius - other.radius,
          )
        }
      }

      expect(clearance).toBeGreaterThan(0)
    }
  },
)

test('restricts public avatar URLs, skips oversized bodies and discards late decodes', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('x', {
        headers: { 'content-type': 'image/png', 'content-length': '3000000' },
      }),
    )
    .mockResolvedValueOnce(
      new Response('x', { headers: { 'content-type': 'image/png' } }),
    )
  const abort = new AbortController()
  const close = vi.fn()
  const decode = vi.fn(() => {
    abort.abort()

    return {
      close,
    }
  })

  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('createImageBitmap', decode)
  const images = new Map()

  await loadAvatars(
    [
      'http://pbs.twimg.com/profile_images/1/a.jpg',
      'https://pbs.twimg.com/profile_images/../a.jpg',
      'https://pbs.twimg.com/profile_images/1/a.jpg',
      'https://pbs.twimg.com/profile_images/2/b.jpg',
    ].map((avatarUrl, index) => ({
      avatarUrl,
      userId: String(index),
    })),
    abort.signal,
    images,
    vi.fn(),
  )
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }),
  )
  expect(decode).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(images.size).toBe(0)
})

test('uses identical preview and PNG coordinates with transparent corners and stable fallback initials', () => {
  const ctx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    clip: vi.fn(),
    arc: vi.fn(),
    drawImage: vi.fn(),
  }
  const images = new Map([['1', vi.fn() as unknown as ImageBitmap]])
  const render = (size: number) =>
    drawCircle(
      { width: size, getContext: () => ctx } as unknown as HTMLCanvasElement,
      {
        profiles: [{ userId: '1' }, { userId: '2', handle: 'peer' }],
        background: 'transparent',
      },
      images,
    )

  expect(render(1280)).toEqual(render(4096))
  expect(ctx.fillRect).toHaveBeenCalledTimes(2)
  expect(ctx.drawImage).toHaveBeenCalledTimes(2)
  expect(ctx.fillText).toHaveBeenCalledWith(
    'P',
    expect.any(Number),
    expect.any(Number),
  )
})

test('loads no more than six portraits at once and retries a missing rendition with the captured URL', async () => {
  let active = 0
  let peak = 0
  const request = vi.fn(async (url: string) => {
    active++
    peak = Math.max(peak, active)
    await Promise.resolve()
    active--

    return url.includes('_normal')
      ? new Response('image', { headers: { 'content-type': 'image/jpeg' } })
      : new Response(null, { status: 404 })
  })
  const decode = vi.fn(() => ({
    close: vi.fn(),
  }))

  vi.stubGlobal('fetch', request)
  vi.stubGlobal('createImageBitmap', decode)
  const images = new Map()
  const profiles = Array.from({ length: 13 }, (_, i) => ({
    userId: String(i),
    avatarUrl: `https://pbs.twimg.com/profile_images/${i}/test_normal.jpg`,
  }))
  const progress = vi.fn()

  await loadAvatars(profiles, new AbortController().signal, images, progress)
  expect(peak).toBe(6)
  expect(images.size).toBe(13)
  expect(progress).toHaveBeenCalledTimes(13)
  expect(request).toHaveBeenCalledTimes(26)
})

test('reuses unchanged portraits and releases removed or replaced bitmaps', async () => {
  const fetch = vi.fn(
    async () => new Response('x', { headers: { 'content-type': 'image/png' } }),
  )
  const decode = vi.fn(async () => ({
    close: vi.fn(),
  }))

  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('createImageBitmap', decode)
  const images = new Map()
  const profiles = ['1', '2', '3'].map(userId => ({
    userId,
    avatarUrl: `https://pbs.twimg.com/profile_images/${userId}/a.jpg`,
  }))
  const signal = new AbortController().signal

  await loadAvatars(profiles, signal, images, vi.fn())
  const owner = images.get('1')
  const removed = images.get('2')
  const replaced = images.get('3')

  await loadAvatars([profiles[0]!, profiles[2]!], signal, images, vi.fn())
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(removed.close).toHaveBeenCalledOnce()
  expect(images.get('1')).toBe(owner)
  await loadAvatars(
    [
      profiles[0]!,
      {
        userId: '3',
        avatarUrl: 'https://pbs.twimg.com/profile_images/3/b.jpg',
      },
    ],
    signal,
    images,
    vi.fn(),
  )
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(replaced.close).toHaveBeenCalledOnce()
  expect(owner.close).not.toHaveBeenCalled()
})

test('sizes preview pixels independently of export resolution', () => {
  expect(getPreviewSize(320, 1)).toBe(320)
  expect(getPreviewSize(320.25, 2)).toBe(641)
  expect(getPreviewSize(720, 3)).toBe(1280)
  expect(getPreviewSize(0, 1)).toBe(1)
})
