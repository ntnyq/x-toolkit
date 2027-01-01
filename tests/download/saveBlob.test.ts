import { createDeferred } from '@ntnyq/utils'
import { expect, onTestFinished, test, vi } from 'vitest'
import {
  BlobSaveCancelledError,
  BlobSaveError,
} from '~/utils/download/blobSaveErrors'
import { saveBlob, saveExport } from '~/utils/download/saveBlob'

const downloads = vi.hoisted(() => ({
  download: vi.fn(async (_options: { url: string }) => 42),
  search: vi.fn(),
  cancel: vi.fn(async () => {}),
  onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  onErased: { addListener: vi.fn(), removeListener: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { downloads },
}))

async function startSave(
  lookup = Promise.resolve([{ id: 42, state: 'in_progress' }]),
) {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  downloads.search.mockReturnValueOnce(lookup)
  const pending = saveBlob(new Blob(['file']), {
    filename: 'file.mp4',
    saveAs: true,
    signal: new AbortController().signal,
  })

  await vi.advanceTimersByTimeAsync(0)

  return {
    pending,
    onChanged(delta: unknown) {
      return downloads.onChanged.addListener.mock.lastCall?.[0](delta)
    },
  }
}

const interrupted = { id: 42, state: { current: 'interrupted' } }
const cancelled = { id: 42, error: { current: 'USER_CANCELED' } }

test.each([
  ['state', interrupted, cancelled],
  ['error', cancelled, interrupted],
])(
  'recognizes a split user cancellation when the %s arrives first',
  async (_, first, second) => {
    const { pending, onChanged } = await startSave()
    const result = pending.catch((error: unknown) => error)

    onChanged(first)
    await vi.advanceTimersByTimeAsync(10)
    onChanged(second)
    expect(await result).toBeInstanceOf(BlobSaveCancelledError)
    expect(vi.getTimerCount()).toBe(0)
  },
)

test('uses a later cancellation reason when the initial lookup reports an interruption', async () => {
  const { pending, onChanged } = await startSave(
    Promise.resolve([{ id: 42, state: 'interrupted' }]),
  )

  onChanged(cancelled)
  await expect(pending).rejects.toBeInstanceOf(BlobSaveCancelledError)
  expect(vi.getTimerCount()).toBe(0)
})

test('times out once when only another download reports a cancellation reason', async () => {
  const { pending, onChanged } = await startSave()

  onChanged(interrupted)
  vi.advanceTimersByTime(50)
  onChanged({ ...cancelled, id: 43 })
  onChanged(interrupted)
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(1000)
  expect(vi.getTimerCount()).toBe(0)
  await expect(pending).rejects.toBeInstanceOf(BlobSaveError)
})

test('fails immediately on a file error and ignores an interruption lookup after cleanup', async () => {
  const lookup = createDeferred<{ id: number; state: string }[]>()
  const { pending, onChanged } = await startSave(lookup.promise)

  onChanged({ ...interrupted, error: { current: 'FILE_FAILED' } })
  await expect(pending).rejects.toBeInstanceOf(BlobSaveError)
  lookup.resolve([{ id: 42, state: 'interrupted' }])
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
})

test('a download that completed before listener registration releases both listeners and its URL', async () => {
  downloads.search.mockResolvedValueOnce([
    { id: 42, state: 'complete', filename: '/Downloads/file (1).mp4' },
  ])
  const revoke = vi.spyOn(URL, 'revokeObjectURL')
  const result = await saveBlob(new Blob(['file']), {
    filename: 'file.mp4',
    saveAs: false,
    signal: new AbortController().signal,
  })

  expect(result.id).toBe(42)
  expect(result.filename).toBe('file (1).mp4')
  expect(revoke).toHaveBeenCalledWith(downloads.download.mock.lastCall?.[0].url)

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
  lookup.resolve([{ id: 42, state: 'complete' }])
  await expect(pending).rejects.toBeInstanceOf(BlobSaveError)
  expect(downloads.onErased.removeListener).toHaveBeenCalledWith(erased)
})

test('cancelling an active save waits for native cancellation and propagates the original reason', async () => {
  const controller = new AbortController()
  const started = createDeferred<void>()

  downloads.search.mockImplementationOnce(async () => {
    started.resolve()

    return [{ id: 42, state: 'in_progress' }]
  })

  const pending = saveBlob(new Blob(['file']), {
    filename: 'file.mp4',
    saveAs: false,
    signal: controller.signal,
  })

  await started.promise
  downloads.search.mockResolvedValueOnce([
    { id: 42, state: 'interrupted', error: 'USER_CANCELED' },
  ])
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

        return [{ id: 42, state: 'in_progress' }]
      })
      .mockResolvedValueOnce([{ id: 42, state: 'complete', filename }])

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

test.each(['USER_CANCELED', 'Download canceled by the user', 'User cancelled'])(
  'classifies a dismissed save dialog (%s)',
  async message => {
    downloads.download.mockRejectedValueOnce(new Error(message))
    await expect(
      saveBlob(new Blob(), { filename: 'x.json' }),
    ).rejects.toBeInstanceOf(BlobSaveCancelledError)
  },
)

test('standalone exports follow browser preferences and ignore only dismissal', async () => {
  downloads.download.mockRejectedValueOnce(new Error('USER_CANCELED'))
  await saveExport(new Blob(), 'x.json')
  expect(downloads.download.mock.lastCall?.[0]).not.toHaveProperty('saveAs')
  downloads.download.mockRejectedValueOnce(new Error('FILE_FAILED'))
  await expect(saveExport(new Blob(), 'x.json')).rejects.toBeInstanceOf(
    BlobSaveError,
  )
})
