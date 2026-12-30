import { expect, test } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  normalizeDownloadBatch,
  normalizeDownloadRequest,
  normalizeVideoDownloadRequest,
} from '../../features/downloads/utils/requests'
import {
  createMediaSelectionRows,
  createQuickDownloadRequests,
  createSelectedDownloadRequests,
} from '../../features/media-selection/utils/selection'
import { buildFilename } from '../../features/preferences/utils/filename'
import { normalizeImageUrl } from '../../utils/video/images'
import { mergePost } from '../../utils/video/media'
import { extractMediaPosts, normalizePost } from '../../utils/video/posts'

const photo = {
  type: 'photo',
  id_str: '123',
  media_url_https: 'https://pbs.twimg.com/media/Ab-c_1.jpg',
}
const imageUrl = 'https://pbs.twimg.com/media/Ab-c_1?format=jpg&name=orig'
const poster = 'https://pbs.twimg.com/ext_tw_video_thumb/123/pu/img/abc.jpg'
const hd = 'https://video.twimg.com/amplify_video/555/vid/1920x1080/movie.mp4'
const sd = 'https://video.twimg.com/amplify_video/555/vid/640x360/movie.mp4'
const hls = 'https://video.twimg.com/amplify_video/555/pl/master.m3u8'
const video = {
  type: 'video',
  id_str: '555',
  video_info: { variants: [{ url: hd }] },
}
const imageRequest = {
  type: 'download-image',
  kind: MEDIA_KINDS.photo,
  postId: '77',
  mediaIndex: 1,
  url: imageUrl,
}

test('rebuilds original image URLs from thumbnail, legacy and article forms', () => {
  for (const url of [
    photo.media_url_https,
    imageUrl,
    imageUrl.replace('orig', 'small&ignored=value#fragment'),
    `${photo.media_url_https}:large`,
  ]) {
    expect(normalizeImageUrl(url)).toBe(imageUrl)
  }

  for (const path of [
    'tweet_video_thumb/aa',
    'amplify_video_thumb/123/img/CO-1',
    'ext_tw_video_thumb/123/pu/img/ABC',
  ]) {
    expect(normalizeImageUrl(`https://pbs.twimg.com/${path}.png`)).toBe(
      `https://pbs.twimg.com/${path}?format=png&name=orig`,
    )
  }

  for (const url of [
    'http://pbs.twimg.com/media/p.jpg',
    'https://user@pbs.twimg.com/media/p.jpg',
    'https://pbs.twimg.com:8080/media/p.jpg',
    'https://pbs.twimg.com.example.com/media/p.jpg',
    'https://pbs.twimg.com/profile_images/123/avatar.jpg',
    'https://pbs.twimg.com/media/x.svg',
    'https://pbs.twimg.com/media/p?format=html',
    hd,
    imageUrl + 'x'.repeat(8192),
  ]) {
    expect(normalizeDownloadRequest({ ...imageRequest, url })).toBeUndefined()
  }

  expect(normalizeDownloadRequest(imageRequest)).toEqual(imageRequest)
  expect(normalizeVideoDownloadRequest(imageRequest)).toBeUndefined()
  expect(
    normalizeDownloadRequest({ ...imageRequest, type: 'download-video' }),
  ).toBeUndefined()
  expect(
    normalizeDownloadBatch({
      type: 'download-videos',
      requests: [
        imageRequest,
        { ...imageRequest, mediaIndex: 2, kind: MEDIA_KINDS.video },
      ],
    }),
  ).toBeUndefined()
})

test('unified cards accept both binding encodings and isolate malformed JSON', () => {
  const value = {
    string_value: JSON.stringify({ media_entities: { '13_555': video } }),
  }

  for (const bindings of [
    { unified_card: value },
    [{ key: 'unified_card', value }],
  ]) {
    const card = {
      legacy: { name: '123:unified_card', binding_values: bindings },
    }

    expect(extractMediaPosts({ rest_id: '77', card })).toMatchObject([
      { media: [{ id: '555', variants: [{ url: hd }] }] },
    ])
    expect(
      extractMediaPosts({
        rest_id: '77',
        media_entities2: [photo],
        card,
      })[0]?.media.map(m => m.id),
    ).toEqual(['123', '555'])
  }

  for (const literal of [
    '{',
    ' '.repeat(512001) + value.string_value,
    'null',
  ]) {
    const card = { binding_values: { unified_card: { string_value: literal } } }

    expect(
      extractMediaPosts({
        rest_id: '77',
        card,
        media_entities2: [photo],
      })[0]?.media.map(m => m.id),
    ).toEqual(['123'])
  }
})

test('combines public, legacy, card and repeated captures without losing qualities, metadata or order', () => {
  const publicVideo = {
    type: 'video',
    media_key: '13_555',
    video_info: { duration_millis: 156000, variants: [{ url: hls }] },
    media_url_https: poster,
    original_info: { width: 1920, height: 1080 },
    ext_alt_text: 'A sample',
    source_status_id_str: '567',
    additional_media_info: {
      source_user: {
        user_results: { result: { core: { screen_name: 'creator' } } },
      },
    },
  }
  const post = {
    rest_id: '77',
    media_entities2: [publicVideo],
    note_tweet: { note_tweet_results: { result: { text: 'a'.repeat(300) } } },
    legacy: {
      full_text: 'short',
      extended_entities: { media: [video] },
      entities: { media: [photo] },
    },
    card: {
      binding_values: {
        unified_card: JSON.stringify({
          media_entities: {
            '13_555': {
              type: 'video',
              video_info: { variants: [{ url: sd }] },
            },
          },
        }),
      },
    },
  }
  const partial = { rest_id: '77', media_entities2: [video] }

  for (const captures of [
    [post, partial],
    [partial, post],
  ]) {
    const merged = normalizePost(extractMediaPosts(captures)[0])

    expect.assert(merged)
    expect(merged.text).toBe('a'.repeat(280))
    expect(merged.media).toMatchObject([
      {
        sourcePostId: '567',
        sourceAuthor: 'creator',
        durationMs: 156000,
        altText: 'A sample',
        originalSize: { width: 1920, height: 1080 },
        hasHls: true,
        hlsUrl: hls,
        variants: [{ url: hd }, { url: sd }],
      },
      { imageUrl, kind: MEDIA_KINDS.photo },
    ])
    const requests = createQuickDownloadRequests(merged, 'smallest')

    expect(requests.map(r => r.url)).toEqual([sd, imageUrl])
    expect(requests[0]).toMatchObject({
      videoTitleContext: { text: merged.text, mediaCount: 1 },
    })
    expect(requests[1]).not.toHaveProperty('videoTitleContext')
    expect(normalizeVideoDownloadRequest(requests[0])?.mediaId).toBe('555')
    expect(normalizeDownloadRequest(requests[1])?.mediaId).toBe('123')
    expect(
      buildFilename(requests[0]!, '{sourceAuthor}-{sourcePostId}-{index}'),
    ).toBe('creator-567-1.mp4')
    const rows = createMediaSelectionRows([merged], 'highest', {
      excludedKeys: ['77:2'],
      variantUrlByKey: {},
    })

    expect(
      createSelectedDownloadRequests(rows, {
        postId: '77',
        mediaIndex: 1,
        posterOnly: true,
      }),
    ).toMatchObject([
      {
        kind: MEDIA_KINDS.poster,
        type: 'download-image',
        url: normalizeImageUrl(poster),
      },
    ])
    expect(
      createSelectedDownloadRequests(rows, { postId: '77', mediaIndex: 2 }),
    ).toMatchObject([{ kind: MEDIA_KINDS.photo, url: imageUrl }])
    expect(createSelectedDownloadRequests(rows)).toHaveLength(1)
  }
})

test('keeps unavailable rows out of all download paths even after partial updates', () => {
  const blocked = {
    ext_media_availability: { status: 'Unavailable', reason: 'Removed' },
  }
  const [post] = extractMediaPosts({
    rest_id: '77',
    media_entities2: [
      { ...video, ...blocked, media_url_https: poster },
      { ...photo, ...blocked },
    ],
  })
  const [partial] = extractMediaPosts({
    rest_id: '77',
    media_entities2: [video, photo],
  })

  expect.assert(post && partial)
  const merged = mergePost(post, partial)

  expect(merged.media.map(m => m.unavailableReason)).toEqual([
    'Removed',
    'Removed',
  ])
  const rows = createMediaSelectionRows([merged], 'highest', {
    excludedKeys: [],
    variantUrlByKey: {},
  })

  expect(createQuickDownloadRequests(merged, 'highest')).toEqual([])
  expect(
    createSelectedDownloadRequests(rows, { mediaIndex: 1, posterOnly: true }),
  ).toEqual([])
  expect(
    createSelectedDownloadRequests(rows, {
      mediaIndex: 1,
    }),
  ).toEqual([])
  expect(createSelectedDownloadRequests(rows, { mediaIndex: 2 })).toEqual([])
})

test('article cover and body images are deduplicated and quoted photos keep their own post', () => {
  const cover = {
    media_info: {
      original_img_url: photo.media_url_https,
      original_img_width: 1024,
      original_img_height: 768,
    },
  }
  const article = {
    article_results: {
      result: {
        cover_media: cover,
        media_entities: [
          cover,
          {},
          {
            media_info: {
              original_img_url: 'https://pbs.twimg.com/media/body.png',
            },
          },
        ],
      },
    },
  }
  const posts = extractMediaPosts({
    rest_id: '77',
    article,
    quoted_status_result: {
      result: { rest_id: '88', media_entities2: [photo] },
    },
  })

  expect(posts).toMatchObject([
    {
      id: '77',
      media: [
        { imageUrl, originalSize: { width: 1024, height: 768 } },
        { imageUrl: 'https://pbs.twimg.com/media/body?format=png&name=orig' },
      ],
    },
    { id: '88', media: [{ imageUrl }] },
  ])
})

test('keeps the player and its cover together when a legacy photo represents the same video', () => {
  const [post] = extractMediaPosts({
    rest_id: '77',
    legacy: {
      extended_entities: { media: [video] },
      entities: {
        media: [{ type: 'photo', id_str: '555', media_url_https: poster }],
      },
    },
  })

  expect(post?.media).toMatchObject([
    {
      kind: MEDIA_KINDS.video,
      imageUrl: normalizeImageUrl(poster),
      variants: [{ url: hd }],
    },
  ])
})

test('keeps an ordinary HLS playlist separate from MP4 and refreshes its query on recapture', () => {
  function capture(url: string) {
    const [post] = extractMediaPosts({
      rest_id: '77',
      media_entities2: [
        photo,
        {
          ...video,
          video_info: {
            variants: [{ url: 'https://example.com/m.m3u8' }, { url }],
          },
        },
      ],
    })

    expect.assert(post)

    return post
  }

  const post = capture(`${hls}?tag=1#fragment`)

  expect(post.media[1]).toMatchObject({
    kind: MEDIA_KINDS.video,
    hasHls: true,
    hlsUrl: `${hls}?tag=1`,
    variants: [],
  })
  const requests = createQuickDownloadRequests(post, 'highest')

  expect(requests).toMatchObject([
    { type: 'download-image', url: imageUrl },
    {
      type: 'download-hls',
      postId: '77',
      mediaIndex: 2,
      mediaId: post.media[1]?.id,
    },
  ])
  expect(JSON.stringify(requests)).not.toContain('m3u8')
  const updated = mergePost(post, capture(`${hls}?tag=2`))

  expect(updated.media[1]?.hlsUrl).toBe(`${hls}?tag=2`)
  expect(mergePost(updated, capture(hd)).media[1]?.hlsUrl).toBe(`${hls}?tag=2`)
  expect(mergePost(updated, capture(hd)).media[1]?.variants[0]?.url).toBe(hd)
})

test('malformed or replay-only playlists cannot suppress a valid MP4 or start an ordinary HLS job', () => {
  for (const hlsUrl of [
    'https://prod-fastly-p.video.pscp.tv/a.m3u8',
    'https://video.twimg.com:123/a.m3u8',
    'https://video.twimg.com.example.com/a.m3u8',
    'https://user@video.twimg.com/a.m3u8',
    'http://video.twimg.com/a.m3u8',
    hd,
    `${hls}?tag= `,
  ]) {
    const media = { id: '1', kind: MEDIA_KINDS.video, hlsUrl }

    expect(normalizePost({ id: '123', media: [media] })).toBeUndefined()
    const post = normalizePost({
      id: '123',
      media: [{ ...media, variants: [{ url: hd }] }],
    })

    expect(post?.media[0]?.hlsUrl).toBeUndefined()
    expect(post?.media[0]?.variants[0]?.url).toBe(hd)
  }
})

test('streamed article videos keep the outer tweet ID, preview and separate HLS and MP4 sources', () => {
  const [post] = extractMediaPosts({
    tweet_result_by_rest_id: {
      rest_id: '77',
      result: {
        __typename: 'Tweet',
        article: {
          article_results: {
            result: {
              cover_media_results: {
                result: {
                  media_id: '222',
                  media_info: {
                    __typename: 'ApiImage',
                    original_img_url: imageUrl,
                  },
                },
              },
              media_entities: [
                {
                  media_id: '333',
                  media_info: {
                    __typename: 'ApiVideo',
                    preview_image: {
                      original_img_url:
                        'https://pbs.twimg.com/amplify_video_thumb/333/img/Abcd.jpg',
                    },
                    variants: [{ url: hls }, { url: hd, bit_rate: 123456 }],
                  },
                },
              ],
            },
          },
        },
      },
    },
  })

  expect(post?.id).toBe('77')
  expect(post?.media).toMatchObject([
    { kind: MEDIA_KINDS.photo, id: '222' },
    {
      kind: MEDIA_KINDS.video,
      id: '333',
      hasHls: true,
      hlsUrl: hls,
      variants: [{ url: hd, bitrate: 123456 }],
    },
  ])
})
