import { expect, test } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { REPLAY_RESOURCES } from '~/constants/replay'
import { MAX_MEDIA_URL_LENGTH } from '../../constants/video'
import {
  createVideoDownloadRequest,
  normalizeVideoDownloadRequest,
} from '../../features/downloads/utils/requests'
import { isAllowedSender } from '../../utils/extension/sender'
import { isRecord } from '../../utils/isRecord'
import { normalizeReplayUrl } from '../../utils/replay/url'
import { extractPostIdFromUrl } from '../../utils/video/identity'
import { extractMediaPosts, normalizePost } from '../../utils/video/posts'
import {
  estimateVariantBytes,
  isXGifPreview,
  normalizeVariants,
  normalizeVideoUrl,
} from '../../utils/video/variants'

/**
 * Allowed HD source with codec path and query parameters for URL normalization.
 */
const URL_HD =
  'https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/1280x720/high.mp4?tag=12'
/**
 * Allowed lower resolution source used in variant ordering and selection tests.
 */
const URL_SD = 'https://video.twimg.com/ext_tw_video/1/pu/vid/640x360/low.mp4'
/**
 * Playlist source used to exercise HLS detection alongside downloadable MP4 renditions.
 */
const URL_HLS = 'https://video.twimg.com/ext_tw_video/1/pu/pl/master.m3u8'

/**
 * Creates a nested X response fixture with MP4 and HLS video versions.
 *
 * @param id - String post identifier used in both modern and legacy response fields.
 * @param type - Media kind to exercise, defaulting to video.
 * @returns A post response object suitable for extraction and normalization tests.
 */
function createTweetFixture(id: string, type = 'video') {
  return {
    rest_id: id,
    legacy: {
      id_str: id,
      full_text: '测试视频',
      extended_entities: {
        media: [
          {
            id_str: '111',
            type,
            video_info: {
              variants: [
                { url: URL_SD, bitrate: 256000 },
                { url: URL_HD, bitrate: 2176000 },
                { url: URL_HLS, content_type: 'application/x-mpegURL' },
              ],
            },
          },
        ],
      },
    },
  }
}

test('keeps large snowflake IDs as strings and supports video routes', () => {
  expect(
    extractPostIdFromUrl(
      'https://x.com/ntnyq/status/2105974296740811141/video/2',
    ),
  ).toBe('2105974296740811141')
  expect(extractPostIdFromUrl('https://mobile.twitter.com/a/status/123')).toBe(
    '123',
  )

  for (const url of [
    'https://x.com.evil.test/a/status/123',
    'https://x.com/a/status/123abc',
    'http://x.com/a/status/123',
  ]) {
    expect(extractPostIdFromUrl(url)).toBeUndefined()
  }
})

test('only accepts HTTPS MP4 media from the exact video host', () => {
  expect(normalizeVideoUrl(`${URL_HD}#fragment`)).toBe(URL_HD)

  for (const url of [
    'blob:https://x.com/id',
    URL_HLS,
    'https://video.twimg.com.evil.test/a.mp4',
    'https://user@video.twimg.com/a.mp4',
    'https://video.twimg.com:8080/a.mp4',
    'https://x.com/a.mp4',
    'javascript:alert(1)',
  ]) {
    expect(normalizeVideoUrl(url), `Media URL: ${url}`).toBeUndefined()
  }
})

test('applies media URL limits after percent-encoding as well as before parsing', () => {
  const query = `?label=${'界'.repeat(Math.ceil(MAX_MEDIA_URL_LENGTH / 8))}`

  expect(normalizeVideoUrl(`${URL_SD}${query}`)).toBeUndefined()
  expect(
    normalizeReplayUrl(`${URL_HLS}${query}`, REPLAY_RESOURCES.playlist),
  ).toBeUndefined()
  expect(normalizeVideoUrl(`${URL_SD}?label=界`)).toBe(
    `${URL_SD}?label=%E7%95%8C`,
  )
})

test('deduplicates, excludes HLS and sorts MP4s by pixels then bitrate', () => {
  const variants = normalizeVariants([
    { url: URL_SD },
    { url: URL_HD, bitrate: 2000000 },
    { url: URL_HD, bitrate: 2000000 },
    { url: URL_HLS },
    null,
  ])

  expect(variants.length).toBe(2)
  expect(variants[0]?.url).toBe(URL_HD)
  expect(variants[0]?.width).toBe(1280)
})

test.each([
  [2_000_000, undefined],
  [undefined, 2_000_000],
  [2_000_000, 1_000_000],
  [2_000_000, Infinity],
])(
  'keeps the highest valid bitrate and size estimate for duplicate MP4s reporting %s then %s',
  (first, second) => {
    const variants = normalizeVariants([
      { url: URL_HD, bitrate: first },
      { url: URL_HD, bitrate: second },
    ])

    const [variant] = variants

    expect(variants).toHaveLength(1)
    expect.assert(variant)
    expect(variant.bitrate).toBe(2_000_000)
    expect(estimateVariantBytes(variant, 10_000)).toBe(2_500_000)
  },
)

test('preserves first-seen order when a higher duplicate bitrate creates a tie', () => {
  const otherHd = URL_HD.replace('high.mp4', 'other.mp4')
  const input = [
    { url: URL_HD, bitrate: 1 },
    { url: otherHd, bitrate: 2 },
    { url: URL_SD, bitrate: 9 },
    { url: URL_HD, bitrate: 2 },
  ]
  const original = structuredClone(input)
  const variants = normalizeVariants(input)

  expect(variants.map(variant => variant.url)).toStrictEqual([
    URL_HD,
    otherHd,
    URL_SD,
  ])
  expect(variants[0]?.bitrate).toBe(2)
  expect(input).toStrictEqual(original)
})

test('record boundaries reject arrays and callable objects with valid-looking fields', () => {
  const callable = Object.assign(() => {}, {
    type: 'download-video',
    postId: '123',
    mediaIndex: 1,
    url: URL_HD,
    id: '123',
    media: [{ variants: [{ url: URL_HD }] }],
  })

  for (const value of [null, [], callable]) {
    expect(isRecord(value)).toBe(false)
    expect(normalizePost(value)).toBeUndefined()
    expect(normalizeVideoDownloadRequest(value)).toBeUndefined()
  }
})

test('extracts timeline, quote, retweet, GIF and multiple media independently', () => {
  const own = createTweetFixture('2105974296740811141')
  const quote = createTweetFixture('2105974296740811142', 'animated_gif')

  own.legacy.extended_entities.media.push({
    ...own.legacy.extended_entities.media[0]!,
    id_str: '222',
  })
  const posts = extractMediaPosts({
    timeline: [{ result: { ...own, quoted_status_result: { result: quote } } }],
    retweet: { result: createTweetFixture('2105974296740811143') },
  })

  expect(posts.length).toBe(3)
  expect(posts.find(post => post.id === own.rest_id)?.media.length).toBe(2)
  expect(posts.find(post => post.id === quote.rest_id)?.media.length).toBe(1)
  expect(posts.every(post => post.media[0]?.variants[0]?.url === URL_HD)).toBe(
    true,
  )
})

test('retains the verified media kind through capture and download request normalization', () => {
  for (const kind of ['animated_gif', 'video']) {
    const [captured] = extractMediaPosts(createTweetFixture('123', kind))
    const post = normalizePost(captured)
    const media = post?.media[0]
    const variant = media?.variants[0]

    expect.assert(post && variant)
    expect(media.kind).toBe(kind)
    const request = createVideoDownloadRequest(post, 1, variant)

    expect(normalizeVideoDownloadRequest(request)?.kind).toBe(kind)
    expect(
      normalizeVideoDownloadRequest({ ...request, kind: MEDIA_KINDS.photo }),
    ).toBeUndefined()
  }

  const fallback = normalizePost({
    id: '123',
    media: [{ variants: [{ url: URL_HD }] }],
  })

  expect.assert(fallback)
  expect(fallback.media[0]?.kind).toBeUndefined()
})

test('recognizes the paired X GIF source and thumbnail on public post pages', () => {
  const gif = 'https://video.twimg.com/tweet_video/DBMDLy_U0AAqUWP.mp4'
  const thumbnail = 'https://pbs.twimg.com/tweet_video_thumb/DBMDLy_U0AAqUWP'

  expect(isXGifPreview(gif, `${thumbnail}?format=jpg&name=large`)).toBe(true)
  expect(isXGifPreview(gif, `${thumbnail}.jpg`)).toBe(true)
  expect(isXGifPreview(URL_HD, thumbnail)).toBe(false)
  expect(isXGifPreview(gif, '')).toBe(false)
  expect(isXGifPreview(gif, `${thumbnail}other.jpg`)).toBe(false)
  expect(
    isXGifPreview(gif, thumbnail.replace('pbs.twimg.com', 'example.com')),
  ).toBe(false)
})

test('keeps HLS-only posts visible with no fake MP4', () => {
  const post = normalizePost({
    id: '123',
    media: [{ id: '1', variants: [{ url: URL_HLS }], hasHls: true }],
  })

  expect(post?.media[0]?.hasHls).toBe(true)
  expect(post?.media[0]?.variants).toStrictEqual([])
})

test('rejects malformed records and ignores images and numeric IDs', () => {
  expect(normalizePost({ id: 123, media: [] })).toBeUndefined()
  expect(
    normalizePost({
      id: '123',
      media: [{ variants: [{ url: 'https://evil.test/a.mp4' }] }],
    }),
  ).toBeUndefined()
  expect(extractMediaPosts(createTweetFixture('123', 'photo'))).toStrictEqual(
    [],
  )
})

test('handles cyclic and malformed response payloads without hanging', () => {
  const cyclic: Record<string, unknown> = { child: createTweetFixture('123') }

  cyclic['self'] = cyclic
  expect(extractMediaPosts(cyclic).length).toBe(1)
  expect(
    extractMediaPosts({ legacy: null, entities: { media: [null, false] } }),
  ).toStrictEqual([])
})

test('validates download filenames and media positions at the background boundary', () => {
  const valid = {
    type: 'download-video',
    postId: '123',
    mediaIndex: 2,
    url: URL_HD,
  }

  expect(normalizeVideoDownloadRequest(valid)).toStrictEqual(valid)

  for (const mediaIndex of [0, 17, 1.5, '1', null]) {
    expect(
      normalizeVideoDownloadRequest({ ...valid, mediaIndex }),
    ).toBeUndefined()
  }

  expect(
    normalizeVideoDownloadRequest({ ...valid, postId: '../test' }),
  ).toBeUndefined()
  expect(
    normalizeVideoDownloadRequest({ ...valid, url: URL_HLS }),
  ).toBeUndefined()
})

test('accepts only this extension popup or an X content script', () => {
  const popup = 'chrome-extension://extension-id/popup.html'

  expect(
    isAllowedSender({ id: 'extension-id', url: popup }, 'extension-id', popup),
  ).toBe(true)
  expect(
    isAllowedSender(
      { id: 'extension-id', url: 'https://x.com/home', tab: {} },
      'extension-id',
      popup,
    ),
  ).toBe(true)
  expect(
    isAllowedSender({ id: 'other', url: popup }, 'extension-id', popup),
  ).toBe(false)
  expect(
    isAllowedSender(
      { id: 'extension-id', url: 'https://example.com', tab: {} },
      'extension-id',
      popup,
    ),
  ).toBe(false)
})

test('reads public post media, details and quoted GIFs without merging their owners', () => {
  const video = createTweetFixture('123').legacy.extended_entities.media[0]
  const post = {
    rest_id: '2132001560066724260',
    details: { full_text: 'Public post', created_at_ms: 1797143757000 },
    legacy: {
      entities: {
        media: [{ expanded_url: 'https://x.com/a/status/123/video/1' }],
      },
    },
    media_entities2: [
      { type: 'photo' },
      video,
      { ...video, id_str: '222' },
      {
        type: 'video',
        video_info: { variants: [{ url: 'https://example.org/bad.mp4' }] },
      },
    ],
    quoted_status_results: {
      result: {
        rest_id: '2131645224367562964',
        media_entities2: createTweetFixture('456', 'animated_gif').legacy
          .extended_entities.media,
      },
    },
  }
  const posts = extractMediaPosts({
    data: { tweet_result_by_rest_id: { result: post } },
  })

  expect(posts).toHaveLength(2)
  expect(posts[0]).toMatchObject({
    id: post.rest_id,
    text: 'Public post',
    createdAt: '2026-12-13T06:35:57.000Z',
    media: [
      { id: '111', kind: MEDIA_KINDS.video, hasHls: true },
      { id: '222', kind: MEDIA_KINDS.video },
    ],
  })
  expect(posts[1]).toMatchObject({
    id: '2131645224367562964',
    media: [{ kind: MEDIA_KINDS.animatedGif }],
  })
})

test('keeps legacy media when the public list is empty or malformed and avoids duplicates', () => {
  const post = createTweetFixture('123')

  for (const media of [
    [],
    null,
    [null, { type: 'video' }],
    post.legacy.extended_entities.media,
  ]) {
    const posts = extractMediaPosts({
      ...post,
      media_entities2: media,
      details: { created_at_ms: 1e30 },
    })

    expect(posts).toEqual(extractMediaPosts(post))
  }
})

test('does not let a nested legacy copy replace more complete public media', () => {
  const post = createTweetFixture('123')
  const [media] = post.legacy.extended_entities.media
  const [captured] = extractMediaPosts({
    ...post,
    details: { full_text: 'Public title' },
    media_entities2: [media, { ...media, id_str: '222' }],
  })

  expect(captured?.media.map(item => item.id)).toEqual(['111', '222'])
  expect(captured?.text).toBe('Public title')
})

test('estimates MP4 size only when duration and bitrate are available', () => {
  const variant = { url: URL_HD, width: 1280, height: 720, bitrate: 2_200_000 }

  expect(estimateVariantBytes(variant, 78_000)).toBe(21_450_000)
  expect(estimateVariantBytes(variant)).toBeUndefined()
  expect(
    estimateVariantBytes({ ...variant, bitrate: 0 }, 78_000),
  ).toBeUndefined()
  expect(estimateVariantBytes(variant, Infinity)).toBeUndefined()
})

test('keeps author and creation date when revisiting the nested legacy object', () => {
  const posts = extractMediaPosts({
    rest_id: '123',
    core: { user_results: { result: { legacy: { screen_name: 'ntnyq' } } } },
    legacy: {
      id_str: '123',
      created_at: 'Fri Oct 02 12:00:00 +0000 2026',
      extended_entities: {
        media: [
          {
            id_str: '1',
            type: 'video',
            video_info: {
              variants: [{ url: 'https://video.twimg.com/1280x720/video.mp4' }],
            },
          },
        ],
      },
    },
  })

  expect(posts[0]?.author).toBe('ntnyq')
  expect(posts[0]?.createdAt).toBe('2026-10-02T12:00:00.000Z')
})

test('reads author from user core even when legacy contains other fields', () => {
  const posts = extractMediaPosts({
    rest_id: '123',
    core: {
      user_results: {
        result: {
          core: { screen_name: 'ntnyq' },
          legacy: { description: 'Sample author' },
        },
      },
    },
    legacy: {
      id_str: '123',
      extended_entities: {
        media: [
          {
            id_str: '1',
            type: 'video',
            video_info: {
              variants: [{ url: 'https://video.twimg.com/1280x720/video.mp4' }],
            },
          },
        ],
      },
    },
  })

  expect(posts[0]?.author).toBe('ntnyq')
})
