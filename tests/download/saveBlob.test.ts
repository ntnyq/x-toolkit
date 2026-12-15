import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { BlobSaveError } from '~/utils/download/blobSaveErrors'
import { saveBlob } from '~/utils/download/saveBlob'

const downloads = vi.hoisted(() => ({
  download: vi.fn(async () => 42),
  search: vi.fn(),
  cancel: vi.fn(async () => {}),
  onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  onErased: { addListener: vi.fn(), removeListener: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { downloads },
}))

test('a download that completed before listener registration releases both listeners and its URL', async () => {
  downloads.search.mockResolvedValueOnce([
    { state: 'complete', filename: '/Downloads/file (1).mp4' },
  ])
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const result = await saveBlob(new Blob(['file']), {
    filename: 'file.mp4',
    saveAs: false,
    signal: new AbortController().signal,
  })

  expect(result.id).toBe(42)
  expect(result.filename).toBe('file (1).mp4')
  expect(revoke).toHaveBeenCalledWith(result.url)

  for (const event of [downloads.onChanged, downloads.onErased]) {
    expect(event.removeListener).toHaveBeenCalledWith(
      event.addListener.mock.lastCall?.[0],
    )
  }
})

test('an erased transfer fails even if the earlier status lookup is still pending', async () => {
  const started = createDeferred<void>()
  const lookup = createDeferred<unknown[]>()

  downloads.search.mockImplementationOnce(() => {
    started.resolve()

    return lookup.promise
  })
  const pending = saveBlob(new Blob(['file']), {
    filename: 'file.mp4',
    saveAs: false,
    signal: new AbortController().signal,
  })

  await started.promise
  const erased = downloads.onErased.addListener.mock.lastCall?.[0]

  erased(42)
  lookup.resolve([{ state: 'complete' }])
  await expect(pending).rejects.toBeInstanceOf(BlobSaveError)
  expect(downloads.onErased.removeListener).toHaveBeenCalledWith(erased)
})

test('cancelling an active save waits for native cancellation and propagates the original reason', async () => {
  const controller = new AbortController()
  const started = createDeferred<void>()

  downloads.search.mockImplementationOnce(async () => {
    started.resolve()

    return [{ state: 'in_progress' }]
  })

  const pending = saveBlob(new Blob(['file']), {
    filename: 'file.mp4',
    saveAs: false,
    signal: controller.signal,
  })

  await started.promise
  controller.abort()
  await expect(pending).rejects.toBe(controller.signal.reason)
  expect(downloads.cancel).toHaveBeenCalledWith(42)
})

test.each([
  [
    'C:\\Downloads\\X-Toolkit\\example\\image (1).jpg',
    'X-Toolkit/example/image (1).jpg',
  ],
  ['/Downloads/other/image (1).jpg', undefined],
  ['/Downloads/X-Toolkit/example/image.gif', undefined],
  ['/Downloads/otherX-Toolkit/example/image.jpg', undefined],
  [undefined, undefined],
])(
  'looks up the final file after a completion event and verifies the destination %s',
  async (filename, savedPath) => {
    const started = createDeferred<void>()

    downloads.search
      .mockImplementationOnce(async () => {
        started.resolve()

        return [{ state: 'in_progress' }]
      })
      .mockResolvedValueOnce([{ state: 'complete', filename }])

    const pending = saveBlob(new Blob(['file']), {
      filename: 'X-Toolkit/example/image.jpg',
      saveAs: true,
      signal: new AbortController().signal,
    })

    await started.promise
    downloads.onChanged.addListener.mock.lastCall?.[0]({
      id: 42,
      state: { current: 'complete' },
    })
    const result = await pending

    expect(result.savedPath).toBe(savedPath)
    expect(result.filename).toBe(filename?.split(/[\\/]/).at(-1))
  },
)
