import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { downloadImage } from '../../entrypoints/background/imageDownload'

const { createDocument, closeDocument, saveBlobUrl } = vi.hoisted(() => ({
  createDocument: vi.fn(async () => {}),
  closeDocument: vi.fn(async () => {}),
  saveBlobUrl: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    permissions: { contains: async () => true },
    runtime: { getURL: (path: string) => `chrome-extension://test${path}` },
    offscreen: { createDocument, closeDocument, Reason: { BLOBS: 'BLOBS' } },
  },
}))
vi.mock('../../utils/download/saveBlob', () => ({
  saveBlobUrl,
  saveBlob: vi.fn(),
}))

function createWorkerDownload() {
  vi.clearAllMocks()

  class WorkerURL extends URL {}

  Object.defineProperty(WorkerURL, 'createObjectURL', { value: undefined })
  vi.stubGlobal('URL', WorkerURL)
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('image', { headers: { 'content-type': 'image/webp' } }),
    ),
  )
  const onSaving = vi.fn()
  const onProgress = vi.fn()
  const run = (mediaIndex: number, directory?: string) =>
    downloadImage(
      {
        type: 'download-image',
        kind: MEDIA_KINDS.photo,
        url: 'https://pbs.twimg.com/media/photo.jpg',
        postId: '123',
        mediaIndex,
      },
      {
        filenameTemplate: '{postId}_{index}_{quality}',
        saveAs: true,
        directory,
        signal: new AbortController().signal,
        onSaving,
        onProgress,
      },
    )

  return {
    run,
    onSaving,
    onProgress,
  }
}

test.each([
  { reason: 'missing API', clients: undefined },
  { reason: 'invalid client list', clients: { matchAll: async () => null } },
  {
    reason: 'missing message handler',
    clients: {
      async matchAll() {
        return [null, { url: 'chrome-extension://test/blob.html' }]
      },
    },
  },
])(
  'rejects unusable worker clients before starting a save ($reason)',
  async ({ clients }) => {
    const { run } = createWorkerDownload()

    vi.stubGlobal('clients', clients)
    await expect(run(1)).rejects.toThrow('downloadFailed')
    expect(saveBlobUrl).not.toHaveBeenCalled()
  },
)

test('concurrent Chrome saves share one offscreen document and close it after the last native save', async () => {
  const { run, onSaving, onProgress } = createWorkerDownload()
  const client = {
    url: 'chrome-extension://test/blob.html',
    postMessage(file: Blob, [port]: MessagePort[]) {
      expect(file.size).toBe(5)
      port?.postMessage('blob:chrome-extension://test/fixture')
      port?.close()
    },
  }

  vi.stubGlobal('clients', {
    matchAll: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([client]),
  })
  const first = createDeferred<void>()
  const second = createDeferred<void>()

  saveBlobUrl
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const saves = [run(1), run(2, 'archive/')]

  await vi.waitFor(() => expect(saveBlobUrl).toHaveBeenCalledTimes(2))
  expect(createDocument).toHaveBeenCalledOnce()
  expect(onProgress).toHaveBeenCalledWith(5, -1)
  expect(onSaving).toHaveBeenCalledTimes(2)
  expect(saveBlobUrl).toHaveBeenCalledWith(
    'blob:chrome-extension://test/fixture',
    {
      filename: '123_1_original.webp',
      saveAs: true,
      signal: expect.any(AbortSignal),
    },
  )
  expect(saveBlobUrl).toHaveBeenCalledWith(
    'blob:chrome-extension://test/fixture',
    {
      filename: 'archive/123_2_original.webp',
      saveAs: true,
      signal: expect.any(AbortSignal),
    },
  )
  first.resolve()
  await Promise.race(saves)
  expect(closeDocument).not.toHaveBeenCalled()
  second.resolve()
  await Promise.all(saves)
  expect(closeDocument).toHaveBeenCalledOnce()
})
