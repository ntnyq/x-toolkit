import { expect, test } from 'vitest'
import {
  normalizeDownloadBatch,
  normalizeDownloadRequest,
} from '../../features/downloads/utils/requests'

test('batch requests preserve unique cross-post media pairs and reject invalid requests', () => {
  const one = {
    type: 'download-video',
    postId: '123',
    mediaIndex: 1,
    url: 'https://video.twimg.com/1280x720/video.mp4',
  }

  expect(
    normalizeDownloadBatch({
      type: 'download-videos',
      requests: [one, { ...one, mediaIndex: 2 }],
    })?.length,
  ).toBe(2)
  expect(
    normalizeDownloadBatch({
      type: 'download-videos',
      requests: [one, { ...one, postId: '456' }],
    })?.length,
  ).toBe(2)
  expect(
    normalizeDownloadBatch({
      type: 'download-videos',
      requests: Array.from({ length: 100 }, (_, index) => ({
        ...one,
        postId: String(index + 1),
      })),
    })?.length,
  ).toBe(100)

  for (const requests of [
    Array.from({ length: 101 }, (_, index) => ({
      ...one,
      postId: String(index + 1),
    })),
    [],
    [one, one],
    [{ ...one, url: 'https://evil.test/a.mp4' }],
  ]) {
    expect(
      normalizeDownloadBatch({ type: 'download-videos', requests }),
    ).toBeUndefined()
  }
})

test('normalized requests omit discarded metadata and submission-only fields', () => {
  const request = {
    type: 'download-video',
    postId: '123',
    mediaIndex: 1,
    url: 'https://video.twimg.com/video.mp4',
  }
  const raw = {
    ...request,
    force: true,
    author: '@invalid',
    sourcePostId: null,
    sourceAuthor: undefined,
    createdAt: 'invalid',
    mediaId: 'auto-1',
    kind: undefined,
  }

  expect(normalizeDownloadRequest(raw)).toStrictEqual(request)
  expect(
    normalizeDownloadBatch({ type: 'download-videos', requests: [raw] }),
  ).toStrictEqual([request])
  expect(raw.mediaId).toBe('auto-1')
})
