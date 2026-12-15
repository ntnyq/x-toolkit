import * as v from 'valibot'
import { expect, test } from 'vitest'
import { FileHistoryRecordSchema } from '~/schemas/fileJob/history'
import { FileJobResponseSchema, FileJobSchema } from '~/schemas/fileJob/request'

const gif = {
  type: 'download-video',
  kind: 'animated_gif',
  postId: '123',
  mediaIndex: 1,
  url: 'https://video.twimg.com/a.mp4',
}
const image = {
  type: 'download-image',
  kind: 'photo',
  postId: '123',
  mediaIndex: 2,
  url: 'https://pbs.twimg.com/media/a.png',
}
const job = {
  filenameTemplate: '{postId}',
  saveAs: true,
  requests: [gif],
  queueIds: [-1],
}

test('file jobs require a single task kind and valid saved preferences', () => {
  expect(v.is(FileJobSchema, job)).toBe(true)
  expect(v.is(FileJobSchema, { ...job, requests: [image] })).toBe(false)

  for (const change of [
    { requests: [gif, image] },
    { requests: [{ ...gif, kind: 'video' }] },
    { requests: [image, image] },
    { requests: [] },
    { filenameTemplate: '../file' },
    { saveAs: 1 },
  ]) {
    expect(v.is(FileJobSchema, { ...job, ...change })).toBe(false)
  }
})

test('a successful file job response requires a valid job', () => {
  expect(v.is(FileJobResponseSchema, { ok: true, job })).toBe(true)
  expect(v.is(FileJobResponseSchema, { ok: true })).toBe(false)
  expect(v.is(FileJobResponseSchema, { ok: false })).toBe(true)
})

test('file history keeps native IDs and blob URLs for current and legacy keys', () => {
  const record = { id: 7, url: 'blob:local', key: 'gif:123' }

  for (const key of ['123/1', 'gif:123', image.url]) {
    expect(v.is(FileHistoryRecordSchema, { ...record, key })).toBe(true)
  }

  expect(v.is(FileHistoryRecordSchema, { ...record, id: -1 })).toBe(false)
  expect(v.is(FileHistoryRecordSchema, { ...record, url: gif.url })).toBe(false)
})
