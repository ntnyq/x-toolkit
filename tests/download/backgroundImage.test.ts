import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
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

test('concurrent Chrome saves share one offscreen document and close it after the last native save', async () => {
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
  const run = (mediaIndex: number) =>
    downloadImage(
      {
        type: 'download-image',
        kind: 'photo',
        url: 'https://pbs.twimg.com/media/photo.jpg',
        postId: '123',
        mediaIndex,
      },
      '{postId}_{index}_{quality}',
      true,
      new AbortController().signal,
      vi.fn(),
      vi.fn(),
    )
  const saves = [run(1), run(2)]

  await vi.waitFor(() => expect(saveBlobUrl).toHaveBeenCalledTimes(2))
  expect(createDocument).toHaveBeenCalledOnce()
  expect(saveBlobUrl).toHaveBeenCalledWith(
    'blob:chrome-extension://test/fixture',
    '123_1_original.webp',
    true,
    expect.any(AbortSignal),
  )
  first.resolve()
  await Promise.race(saves)
  expect(closeDocument).not.toHaveBeenCalled()
  second.resolve()
  await Promise.all(saves)
  expect(closeDocument).toHaveBeenCalledOnce()
})
