import { expect, test, vi } from 'vitest'
import {
  downloadFileJobItem,
  readFileJob,
} from '../../features/file-jobs/fileJob'
import type { ImageDownloadRequest } from '../../features/downloads/types'

const { sendMessage, save, search, get, set } = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  save: vi.fn(),
  search: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: { id: 'extension', sendMessage },
    storage: { local: { get, set } },
    downloads: { search },
  },
}))
vi.mock('../../utils/download/saveBlob', () => ({
  saveBlob: save,
}))
vi.mock('../../utils/logger', () => ({
  logger: {
    withTag() {
      return {
        warn: vi.fn(),
      }
    },
  },
}))

const request: ImageDownloadRequest = {
  type: 'download-image',
  kind: 'photo',
  url: 'https://pbs.twimg.com/media/sample?format=jpg&name=orig',
  postId: '123',
  mediaIndex: 1,
}
const settings = {
  filenameTemplate: '{postId}_{index}_{quality}',
  saveAs: true,
}

test('only restores image requests on the image page, with valid save preferences', async () => {
  sendMessage.mockResolvedValue({
    ok: true,
    job: { requests: [request], ...settings },
  })
  expect(await readFileJob(true)).toEqual({ requests: [request], ...settings })
  expect(await readFileJob(false)).toBeUndefined()
  sendMessage.mockResolvedValue({
    ok: true,
    job: { requests: [request], ...settings, filenameTemplate: '../file' },
  })
  expect(await readFileJob(true)).toBeUndefined()
})

test('saves local image bytes, reports fallback sizes and confirms duplicates before fetching again', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => new Response(null, { status: 404 }))
    .mockImplementation(
      async () =>
        new Response('image', { headers: { 'content-type': 'image/png' } }),
    )

  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('navigator', {
    locks: {
      request(_key: string, _options: unknown, run: () => Promise<unknown>) {
        return run()
      },
    },
  })
  const signal = new AbortController().signal
  const progress = vi.fn()
  const saved = { id: 5, url: 'blob:local' }

  get.mockResolvedValue({})
  set.mockResolvedValue(undefined)
  save.mockResolvedValue(saved)
  expect(
    await downloadFileJobItem(request, settings, false, signal, progress),
  ).toEqual({
    status: 'complete',
    bytes: expect.any(Number),
    filename: '123_1_4096x4096.png',
    size: '4096x4096',
  })
  expect(save).toHaveBeenCalledWith(
    expect.any(Blob),
    '123_1_4096x4096.png',
    true,
    signal,
  )
  expect(progress.mock.calls.flat()).toEqual(['waiting', 'fetching', 'saving'])
  const record = { ...saved, key: request.url }

  expect(set).toHaveBeenCalledWith({ imageDownloadHistory: [record] })

  get.mockResolvedValue({
    imageDownloadHistory: [
      { ...record, id: -1 },
      { ...record, url: 'https://example.org/not-a-blob' },
      record,
    ],
  })
  search.mockResolvedValue([
    { ...saved, exists: true, state: 'complete', byExtensionId: 'extension' },
  ])
  expect(
    await downloadFileJobItem(request, settings, false, signal, progress),
  ).toEqual({ status: 'duplicate' })
  expect(search).toHaveBeenCalledWith({ id: saved.id })
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(
    await downloadFileJobItem(request, settings, true, signal, progress),
  ).toMatchObject({ status: 'complete', filename: '123_1_original.png' })
})
