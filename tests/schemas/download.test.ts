import * as v from 'valibot'
import { expect, expectTypeOf, test } from 'vitest'
import {
  ClearDownloadsRequestSchema,
  DownloadActionRequestSchema,
  GetDownloadsRequestSchema,
} from '~/schemas/download/action'
import { DownloadRecordSchema } from '~/schemas/download/record'
import {
  DownloadBatchSchema,
  DownloadRequestSchema,
  DownloadSubmissionSchema,
} from '~/schemas/download/request'
import {
  DownloadBatchResponseSchema,
  DownloadResponseSchema,
  EnqueueResultSchema,
} from '~/schemas/download/response'
import { DownloadStatusSchema } from '~/schemas/download/status'
import type {
  DownloadRecord,
  DownloadRequest,
  DownloadStatus,
  EnqueueResult,
  HlsDownloadRequest,
  ImageDownloadRequest,
  VideoDownloadRequest,
} from '~/features/downloads/types'
import type { StoredDownloadRecordSchema } from '~/schemas/download/record'
import type { FileTaskIdentitySchema } from '~/schemas/download/request'

const video = {
  type: 'download-video',
  postId: '123',
  mediaIndex: 1,
  url: 'https://video.twimg.com/movie.mp4',
}
const image = {
  type: 'download-image',
  kind: 'poster',
  postId: '456',
  mediaIndex: 1,
  url: 'https://pbs.twimg.com/media/example.jpeg',
}

test('download requests and restored records fit the manager contracts', () => {
  expectTypeOf<DownloadRequest>().toEqualTypeOf<
    VideoDownloadRequest | ImageDownloadRequest | HlsDownloadRequest
  >()
  expectTypeOf<
    v.InferOutput<typeof StoredDownloadRecordSchema>
  >().toExtend<DownloadRecord>()
  expectTypeOf<DownloadRecord['request']>().toEqualTypeOf<
    | Omit<VideoDownloadRequest, 'videoTitleContext'>
    | HlsDownloadRequest
    | v.InferOutput<typeof FileTaskIdentitySchema>
  >()
  expectTypeOf<DownloadStatus['createdAt']>().toEqualTypeOf<
    string | undefined
  >()
  expectTypeOf<EnqueueResult>().toExtend<
    { ok: true; downloadId: number } | { ok: false; error: string }
  >()
  expectTypeOf<
    { ok: true; downloadId: number } | { ok: false; error: string }
  >().toExtend<EnqueueResult>()
})

test('requests normalize source URLs, media keys and optional filename metadata', () => {
  const output = v.parse(DownloadRequestSchema, {
    ...video,
    url: `${video.url}#preview`,
    mediaId: '13_902',
    createdAt: '2026-01-02T00:30:00+08:00',
    author: '@invalid',
    sourceAuthor: 'Alice',
    sourcePostId: 'invalid',
    extra: true,
  })

  expect(output).toEqual({
    ...video,
    mediaId: '902',
    createdAt: '2026-01-01T16:30:00.000Z',
    sourceAuthor: 'Alice',
  })
  expect(v.parse(DownloadRequestSchema, image).url).toBe(
    'https://pbs.twimg.com/media/example?format=jpg&name=orig',
  )
  expect(
    v.parse(DownloadRequestSchema, { ...video, createdAt: 'invalid' })
      .createdAt,
  ).toBeUndefined()
})

test('media kinds cannot cross the image and MP4 source boundaries', () => {
  for (const input of [
    { ...video, kind: 'photo' },
    { ...image, kind: 'animated_gif' },
    { ...image, url: video.url },
    { ...video, url: image.url },
    { ...video, url: 'http://video.twimg.com/a.mp4' },
    { ...video, url: 'https://video.twimg.com/a.m3u8' },
    { ...video, url: 'https://video.twimg.com.example.org/a.mp4' },
    { ...video, postId: '1'.repeat(26) },
    { ...video, mediaIndex: 0 },
    { ...video, mediaIndex: 1.5 },
    { ...video, mediaIndex: 17 },
  ]) {
    expect(v.is(DownloadRequestSchema, input)).toBe(false)
  }
})

test('only explicit boolean flags can confirm a repeat submission', () => {
  for (const input of [
    video,
    image,
    { type: 'download-videos', requests: [video] },
  ]) {
    expect(v.is(DownloadSubmissionSchema, input)).toBe(true)
    expect(v.is(DownloadSubmissionSchema, { ...input, force: true })).toBe(true)
    expect(v.is(DownloadSubmissionSchema, { ...input, force: 'true' })).toBe(
      false,
    )
    expect(v.is(DownloadSubmissionSchema, { ...input, force: undefined })).toBe(
      false,
    )
  }
})

test('batches reject invalid or repeated pairs and enforce the limit before parsing items', () => {
  const batch = { type: 'download-videos', requests: [video, image] }
  const requests = Array.from({ length: 100 }, (_, i) => ({
    ...video,
    postId: String(i),
  }))

  const sparse = [video]

  sparse.length = 2
  const oversized = [...requests, video]

  Object.defineProperty(oversized, 0, {
    get() {
      throw new Error('Oversized batch items should not be read')
    },
  })

  expect(v.is(DownloadBatchSchema, batch)).toBe(true)
  expect(v.is(DownloadBatchSchema, { ...batch, requests })).toBe(true)

  for (const entries of [
    [],
    [video, { ...image, postId: video.postId }],
    [video, { ...image, url: '' }],
    sparse,
    oversized,
  ]) {
    expect(v.is(DownloadBatchSchema, { ...batch, requests: entries })).toBe(
      false,
    )
  }
})

test('arrays with named properties cannot act as submissions or batch items', () => {
  const array = Object.assign([], video)

  expect(v.is(DownloadSubmissionSchema, array)).toBe(false)
  expect(
    v.is(DownloadBatchSchema, { type: 'download-videos', requests: [array] }),
  ).toBe(false)
})

test('signed queue IDs and legacy progress are valid while malformed statuses are rejected', () => {
  const record = { id: -2, request: video, filename: 'movie.mp4' }
  const status = {
    id: record.id,
    filename: record.filename,
    postId: '123',
    mediaIndex: 16,
    bytesReceived: 0,
    totalBytes: -1,
    startedAt: 0,
    state: 'queued',
  }

  expect(v.is(DownloadRecordSchema, record)).toBe(true)
  expect(v.is(DownloadRecordSchema, { ...record, request: image })).toBe(false)
  expect(v.is(DownloadRecordSchema, { ...record, queueId: 1 })).toBe(false)
  expect(v.is(DownloadStatusSchema, status)).toBe(true)

  for (const change of [
    { id: Number.MAX_SAFE_INTEGER + 1 },
    { mediaId: '3_123' },
    { bytesReceived: Infinity },
    { startedAt: Number.NaN },
    { createdAt: 0 },
    { state: 'unknown' },
  ]) {
    expect(v.is(DownloadStatusSchema, { ...status, ...change })).toBe(false)
  }
})

test('history actions accept only supported operations and safe IDs', () => {
  const action = { type: 'download-action', action: 'retry', downloadId: -1 }

  expect(v.is(DownloadActionRequestSchema, action)).toBe(true)
  expect(
    v.is(DownloadActionRequestSchema, { ...action, action: 'remove' }),
  ).toBe(false)
  expect(
    v.is(GetDownloadsRequestSchema, { type: 'get-downloads', postId: '123' }),
  ).toBe(true)
  expect(v.is(ClearDownloadsRequestSchema, { type: 'clear-downloads' })).toBe(
    true,
  )
  expect(
    v.is(ClearDownloadsRequestSchema, { type: 'clear-downloads', ids: [1.2] }),
  ).toBe(false)
})

test('batch replies retain per-item failures and distinguish conversions from native downloads', () => {
  const native = { ok: true, downloadId: -1 }
  const conversion = { ok: true, conversion: 'gif' }
  const error = { ok: false, error: 'duplicateDownload' }
  const results = [native, conversion, error].map((result, i) => ({
    postId: '123',
    mediaIndex: i + 1,
    result,
  }))

  expect(v.is(DownloadBatchResponseSchema, { ok: true, results })).toBe(true)
  expect(v.is(DownloadBatchResponseSchema, error)).toBe(true)
  expect(
    v.is(DownloadResponseSchema, { ...native, conversion: 'unknown' }),
  ).toBe(false)
  expect(v.is(DownloadResponseSchema, { ...native, ...conversion })).toBe(false)
  expect(v.is(EnqueueResultSchema, conversion)).toBe(false)
  expect(v.is(DownloadResponseSchema, { ok: false })).toBe(false)
})
