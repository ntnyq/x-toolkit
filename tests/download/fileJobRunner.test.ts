import { createDeferred } from '@ntnyq/utils'
import { beforeEach, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { useFileJobRunner } from '../../features/file-jobs/composables/useFileJobRunner'
import { createClick } from '../helpers/events'

const { read, save, contains, request } = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  contains: vi.fn(),
  request: vi.fn(),
}))

let action: (id: number, action: 'start' | 'cancel' | 'retry') => boolean
const ready = vi.fn()
const report = vi.fn()

vi.mock('../../features/file-jobs/utils/taskQueue', () => ({
  listenForFileActions(_pageId: string, fn: typeof action) {
    action = fn
  },
  markFileTaskReady: (...args: unknown[]) => ready(...args),
  reportFileTask: (...args: unknown[]) => report(...args),
  toTaskUpdate: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: { sendMessage: async () => {} },
    permissions: { contains, request },
  },
}))
vi.mock('../../features/file-jobs/utils/fileJob', () => ({
  readFileJob: read,
  downloadFileJobItem: save,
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
let mount: () => Promise<void>
let hide: () => void

vi.mock('@vueuse/core', () => ({
  useEventListener(_window: Window, event: string, fn: () => void) {
    if (event === 'pagehide') {
      hide = fn
    }
  },
}))
const click = createClick(true)

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', {})
  vi.stubGlobal('onMounted', (fn: typeof mount) => {
    mount = fn
  })
  ready.mockResolvedValue(true)
  report.mockResolvedValue(true)
  read.mockResolvedValue({
    queueIds: [-1, -2],
    filenameTemplate: '{postId}',
    saveAs: true,
    directories: ['first/', 'second/'],
    requests: [
      { postId: '123', mediaIndex: 1 },
      { postId: '123', mediaIndex: 2 },
    ],
  })
  contains.mockResolvedValue(true)
  request.mockResolvedValue(true)
  save.mockResolvedValue({ status: 'complete', filename: 'sample.gif' })
})
test.each(['pagehide', 'dispose'])(
  'ignores late permission checks after %s',
  async event => {
    const scope = effectScope()
    const granted = createDeferred<boolean>()

    contains.mockReturnValue(granted.promise)
    scope.run(() => useFileJobRunner())
    const pending = mount()

    await Promise.resolve()
    expect(contains).toHaveBeenCalledOnce()

    if (event === 'pagehide') {
      hide()
    } else {
      scope.stop()
    }

    granted.resolve(true)
    await pending
    expect(save).not.toHaveBeenCalled()
    scope.stop()
  },
)
test('closing during job restoration skips the permission check', async () => {
  const scope = effectScope()

  scope.run(() => useFileJobRunner())
  const pending = mount()

  hide()
  await pending
  expect(contains).not.toHaveBeenCalled()
  scope.stop()
})
test('GIFs register once after a trusted permission gesture and wait for the manager to start', async ({
  onTestFinished,
}) => {
  const scope = effectScope()

  onTestFinished(() => scope.stop())
  contains.mockResolvedValue(false)
  const job = scope.run(() => useFileJobRunner())

  expect.assert(job)
  await mount()
  await job.start(createClick(false))
  expect(request).not.toHaveBeenCalled()
  await job.start(click)
  const pageId = read.mock.calls[0]?.[0]

  expect(ready.mock.calls).toEqual([
    [pageId, -1, false],
    [pageId, -2, false],
  ])
  expect(save).not.toHaveBeenCalled()
  save.mockImplementationOnce(
    (_item, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      ),
  )
  expect(action(-1, 'start')).toBe(true)
  expect(action(-2, 'start')).toBe(false)
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ mediaIndex: 1 }),
    expect.objectContaining({
      filenameTemplate: '{postId}',
      saveAs: true,
      directory: 'first/',
      signal: expect.any(AbortSignal),
      onProgress: expect.any(Function),
    }),
  )
  job.cancelJob()
  await vi.waitFor(() =>
    expect(report).toHaveBeenCalledWith(pageId, -1, { state: 'cancelled' }),
  )
  await job.retry(0, click)
  expect(ready).toHaveBeenLastCalledWith(pageId, -1, true)
  expect(action(-1, 'start')).toBe(true)
  await vi.waitFor(() =>
    expect(job.items.value[0]?.state.status).toBe('complete'),
  )
  expect(action(-2, 'cancel')).toBe(true)
  expect(action(-2, 'start')).toBe(false)
  expect(save).toHaveBeenCalledTimes(2)
})

test('permission denial leaves conversion pending and disposal ignores later starts', async () => {
  const scope = effectScope()

  contains.mockResolvedValue(false)
  request.mockResolvedValue(false)
  const job = scope.run(() => useFileJobRunner())

  expect.assert(job)
  await mount()
  await job.start(click)
  expect(job.pageError.value).toBe('gif.permissionDenied')
  expect(ready).not.toHaveBeenCalled()
  scope.stop()
  expect(action(-1, 'start')).toBe(false)
})

test('collects a completed GIF only on a trusted action and keeps bytes out of queue updates', async ({
  onTestFinished,
}) => {
  const scope = effectScope()
  const store = vi.fn().mockResolvedValue({ status: 'added' })

  onTestFinished(() => {
    scope.stop()
    vi.doUnmock('../../features/memes/utils/images')
  })
  vi.doMock('../../features/memes/utils/images', () => ({
    storeImage: store,
  }))
  const gif = new Blob(['encoded'], { type: 'image/gif' })

  save.mockResolvedValueOnce({
    status: 'complete',
    filename: 'sample.gif',
    bytes: gif.size,
    gif,
  })
  const job = scope.run(() => useFileJobRunner())

  expect.assert(job)
  await mount()
  expect(action(-1, 'start')).toBe(true)
  await vi.waitFor(() =>
    expect(job.items.value[0]?.state.status).toBe('complete'),
  )
  expect(report.mock.calls.at(-1)?.[2]).not.toHaveProperty('gif')
  await job.collectGif(0, createClick(false))
  expect(store).not.toHaveBeenCalled()
  await Promise.all([job.collectGif(0, click), job.collectGif(0, click)])
  expect(store).toHaveBeenCalledOnce()
  const [file, postId] = store.mock.calls[0]!

  expect(postId).toBe('123')
  expect(file.name).toBe('X-123-1.gif')
  expect(await file.text()).toBe('encoded')
  expect(job.items.value[0]?.state).toMatchObject({
    status: 'complete',
    collection: 'added',
    gif: undefined,
  })
})
