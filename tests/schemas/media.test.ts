import * as v from 'valibot'
import { expect, expectTypeOf, test } from 'vitest'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import {
  CaptureMessageSchema,
  ContentRequestSchema,
} from '~/schemas/media/capture'
import { MediaItemSchema } from '~/schemas/media/item'
import { MediaPostSchema } from '~/schemas/media/post'
import { PageMediaSnapshotSchema } from '~/schemas/media/snapshot'
import { BroadcastReplaySchema } from '~/schemas/replay/broadcast'
import {
  GetBroadcastReplayRequestSchema,
  OpenBroadcastReplayRequestSchema,
} from '~/schemas/replay/request'
import { BroadcastReplayResponseSchema } from '~/schemas/replay/response'
import type { MediaPost } from '~/types/video'
import type { BroadcastReplay } from '~/utils/replay/broadcast'

const item = { id: 'auto-1', hasHls: false, variants: [] }
const variant = {
  url: 'https://video.twimg.com/a.mp4',
  width: 0,
  height: 0,
  bitrate: 0,
}
const broadcastId = 'abc-12'
const post = { id: 'broadcast-abc-12', text: '', media: [], broadcastId }

test('normalized media distinguish photos, streams and unavailable placeholders', () => {
  const photo = {
    ...item,
    kind: 'photo',
    imageUrl: 'https://pbs.twimg.com/media/p.jpg',
  }

  expect(v.is(MediaItemSchema, photo)).toBe(true)
  expect(v.is(MediaItemSchema, { ...photo, hasHls: true })).toBe(false)
  expect(v.is(MediaItemSchema, item)).toBe(false)
  expect(v.is(MediaItemSchema, { ...item, hasHls: true })).toBe(true)
  expect(v.is(MediaItemSchema, { ...item, unavailableReason: '' })).toBe(true)
  expect(v.is(MediaItemSchema, { ...item, variants: [variant] })).toBe(true)
  expect(
    v.is(MediaItemSchema, {
      ...item,
      variants: [{ ...variant, bitrate: Infinity }],
    }),
  ).toBe(false)
  expect(v.is(MediaItemSchema, { ...photo, durationMs: 0 })).toBe(false)
})

test('timeline posts require media or a broadcast card, while replay IDs must match', () => {
  expectTypeOf<MediaPost['broadcastId']>().toEqualTypeOf<string | undefined>()
  expectTypeOf<MediaPost['relatedBroadcastId']>().toEqualTypeOf<
    string | undefined
  >()
  const timeline = { id: '123', text: '', media: [] }

  expect(v.is(MediaPostSchema, timeline)).toBe(false)
  expect(
    v.is(MediaPostSchema, { ...timeline, relatedBroadcastId: broadcastId }),
  ).toBe(true)
  expect(
    v.is(MediaPostSchema, {
      ...timeline,
      media: [{ ...item, variants: [variant] }],
    }),
  ).toBe(true)
  expect(v.is(MediaPostSchema, post)).toBe(true)
  expect(v.is(MediaPostSchema, { ...post, broadcastId: 'another' })).toBe(false)
})

test('replays accept playlists from both permitted hosts and reject segment URLs', () => {
  expectTypeOf<BroadcastReplay['post']>().toExtend<MediaPost>()
  expectTypeOf<BroadcastReplay['post']['broadcastId']>().toEqualTypeOf<string>()

  for (const host of ['video.twimg.com', 'prod-fastly-p.video.pscp.tv']) {
    const playlist = `https://${host}/a.m3u8`

    expect(
      v.parse(BroadcastReplaySchema, {
        post,
        playlist: `${playlist}#fragment`,
      }),
    ).toEqual({ post, playlist })
  }

  for (const playlist of [
    'https://video.twimg.com/a.ts',
    'https://example.org/a.m3u8',
    'http://video.twimg.com/a.m3u8',
    'https://video.twimg.com:8443/a.m3u8',
  ]) {
    expect(v.is(BroadcastReplaySchema, { post, playlist })).toBe(false)
  }
})

test('only the open request needs a broadcast identifier in its payload', () => {
  const open = { type: 'open-broadcast-replay-v1', broadcastId }

  expect(v.is(OpenBroadcastReplayRequestSchema, open)).toBe(true)
  expect(
    v.is(OpenBroadcastReplayRequestSchema, { ...open, broadcastId: 'a/b' }),
  ).toBe(false)
  expect(
    v.is(GetBroadcastReplayRequestSchema, { type: 'get-broadcast-replay-v1' }),
  ).toBe(true)
})

test('snapshots keep valid entries and restore optional capture fields independently', () => {
  const media = [
    null,
    {
      variants: [
        { url: 'https://example.org/video.mp4' },
        { url: `${variant.url}#fragment`, bit_rate: 100 },
      ],
      durationMs: -1,
      sourceAuthor: '@invalid',
      originalSize: { width: 0, height: 20 },
      imageUrl: 'invalid',
    },
    ...Array.from({ length: 14 }, () => null),
    { hasHls: true },
  ]
  const snapshot = v.parse(PageMediaSnapshotSchema, {
    currentPostId: post.id,
    posts: [
      null,
      { id: '123', media, author: '@invalid', text: 'x'.repeat(300) },
      { ...post, text: undefined, createdAt: 'invalid' },
      { id: '456', media: [] },
    ],
  })

  expect(snapshot).toStrictEqual({
    captureReady: false,
    currentPostId: post.id,
    posts: [
      {
        id: '123',
        text: 'x'.repeat(280),
        media: [{ ...item, variants: [{ ...variant, bitrate: 100 }] }],
      },
      post,
    ],
  })
})

test('capture messages check the channel and keep replay playlists separate from timeline posts', () => {
  const replay = { post, playlist: 'https://video.twimg.com/a.m3u8' }
  const message = {
    channel: MEDIA_CAPTURE_CHANNEL,
    type: 'broadcast-replay',
    replay,
  }

  expect(v.is(CaptureMessageSchema, message)).toBe(true)
  expect(v.is(CaptureMessageSchema, { ...message, channel: 'other' })).toBe(
    false,
  )
  expect(v.is(CaptureMessageSchema, { ...message, type: 'post', post })).toBe(
    false,
  )
  expect(
    v.is(ContentRequestSchema, {
      type: 'get-captured-broadcast-replay',
      broadcastId: 'a/b',
    }),
  ).toBe(false)
  expect(
    v.parse(BroadcastReplayResponseSchema, {
      ok: true,
      replay: {
        ...replay,
        post: { ...post, text: null },
        playlist: `${replay.playlist}#preview`,
      },
    }),
  ).toStrictEqual({ ok: true, replay })
  expect(v.is(BroadcastReplayResponseSchema, { ok: true })).toBe(false)
})
