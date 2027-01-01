import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { downloadImage } from '../../entrypoints/background/imageDownload'

const { createDocument, closeDocument, download, cancel } = vi.hoisted(() => ({
  createDocument: vi.fn(async () => {}),
  closeDocument: vi.fn(async () => {}),
  cancel: vi.fn(async () => {}),
  download: vi.fn<() => Promise<number>>(),
}))

vi.mock('#imports', () => ({
  browser: {
    downloads: {
      download,
      cancel,
      search: vi.fn(async ({ id }: { id: number }) => [
        { id, state: 'complete' },
      ]),
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    permissions: { contains: async () => true },
    runtime: { getURL: (path: string) => `chrome-extension://test${path}` },
    offscreen: { createDocument, closeDocument, Reason: { BLOBS: 'BLOBS' } },
  },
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
  const run = (
    mediaIndex: number,
    directory?: string,
    signal = new AbortController().signal,
  ) =>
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
        signal,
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
    expect(download).not.toHaveBeenCalled()
  },
)

function provideDocument(reply = 'blob:chrome-extension://test/fixture') {
  const release = vi.fn()
  const client = {
    url: 'chrome-extension://test/blob.html',
    postMessage: vi.fn((file: Blob, [port]: MessagePort[]) => {
      expect(file.size).toBe(5)
      port!.addEventListener('message', event => {
        release(event.data)
        port!.close()
      })
      port!.start()

      if (reply) {
        port!.postMessage(reply)
      }
    }),
  }

  vi.stubGlobal('clients', {
    matchAll: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([client]),
  })

  return {
    release,
    client,
  }
}

test('concurrent saves share the document until the last native save', async () => {
  const { run, onSaving, onProgress } = createWorkerDownload()
  const { release } = provideDocument()
  const first = createDeferred<number>()
  const second = createDeferred<number>()

  download
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const saves = [run(1), run(2, 'archive/')]

  await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(2))
  expect(createDocument).toHaveBeenCalledOnce()
  expect(onProgress).toHaveBeenCalledWith(5, -1)
  expect(onSaving).toHaveBeenCalledTimes(2)

  for (const filename of [
    '123_1_original.webp',
    'archive/123_2_original.webp',
  ]) {
    expect(download).toHaveBeenCalledWith({
      url: 'blob:chrome-extension://test/fixture',
      filename,
      saveAs: true,
      conflictAction: 'uniquify',
    })
  }

  first.resolve(41)
  await Promise.race(saves)
  await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1))
  expect(closeDocument).not.toHaveBeenCalled()
  second.resolve(42)
  await Promise.all(saves)
  await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(2))
  expect(closeDocument).toHaveBeenCalledOnce()
})

test('an abort before ID assignment retains the URL until native cancellation', async () => {
  const { run } = createWorkerDownload()
  const { release } = provideDocument()
  const id = createDeferred<number>()
  const controller = new AbortController()

  download.mockReturnValueOnce(id.promise)
  const pending = run(1, undefined, controller.signal)

  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
  controller.abort()
  await expect(pending).rejects.toBe(controller.signal.reason)
  expect(closeDocument).not.toHaveBeenCalled()
  expect(release).not.toHaveBeenCalled()
  const cancellation = createDeferred<void>()

  cancel.mockReturnValueOnce(cancellation.promise)
  id.resolve(42)
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith(42))
  expect(closeDocument).not.toHaveBeenCalled()
  expect(release).not.toHaveBeenCalled()
  cancellation.resolve()
  await vi.waitFor(() => expect(release).toHaveBeenCalledWith('release'))
  expect(closeDocument).toHaveBeenCalledOnce()
})

test('aborting a pending URL request releases the private channel without downloading', async () => {
  const { run } = createWorkerDownload()
  const { client, release } = provideDocument('')
  const controller = new AbortController()
  const pending = run(1, undefined, controller.signal)

  await vi.waitFor(() => expect(client.postMessage).toHaveBeenCalledOnce())
  controller.abort()
  await expect(pending).rejects.toBe(controller.signal.reason)
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
  expect(download).not.toHaveBeenCalled()
  expect(closeDocument).toHaveBeenCalledOnce()
})

test('rejects a foreign URL and releases the channel', async () => {
  const { run } = createWorkerDownload()
  const { release } = provideDocument('blob:chrome-extension://other/image')

  await expect(run(1)).rejects.toThrow('downloadFailed')
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
  expect(download).not.toHaveBeenCalled()
  expect(closeDocument).toHaveBeenCalledOnce()
})

test('a new save waits for the old document to finish closing', async () => {
  const { run, onSaving } = createWorkerDownload()
  const closing = createDeferred<void>()

  closeDocument.mockReturnValueOnce(closing.promise)
  provideDocument()
  download.mockResolvedValueOnce(1).mockResolvedValueOnce(2)
  await run(1)
  expect(closeDocument).toHaveBeenCalledOnce()
  provideDocument()
  const second = run(2)

  await vi.waitFor(() => expect(onSaving).toHaveBeenCalledTimes(2))
  expect(createDocument).toHaveBeenCalledOnce()
  closing.resolve()
  await second
  expect(createDocument).toHaveBeenCalledTimes(2)
  expect(closeDocument).toHaveBeenCalledTimes(2)
})

test('failed startup does not close another document or block the next save', async () => {
  const { run } = createWorkerDownload()

  provideDocument()
  createDocument.mockRejectedValueOnce(new Error('busy'))
  await expect(run(1)).rejects.toThrow('downloadFailed')
  expect(closeDocument).not.toHaveBeenCalled()
  provideDocument()
  download.mockResolvedValueOnce(2)
  await run(2)
  expect(closeDocument).toHaveBeenCalledOnce()
})
