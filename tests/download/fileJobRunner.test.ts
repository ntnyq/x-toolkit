import { createDeferred } from '@ntnyq/utils'
import { beforeEach, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { FILE_JOB_STATES } from '~/features/file-jobs/constants'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { useFileJobRunner } from '../../features/file-jobs/composables/useFileJobRunner'
import { createClick } from '../helpers/events'
import type { FileJobAction } from '~/schemas/fileJob/actions'

const { read, save, contains, request } = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  contains: vi.fn(),
  request: vi.fn(),
}))

let action: (id: number, action: FileJobAction) => boolean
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
  save.mockResolvedValue({
    status: FILE_JOB_STATES.complete,
    filename: 'sample.gif',
  })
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
  expect(action(-1, FILE_JOB_ACTIONS.start)).toBe(true)
  expect(action(-2, FILE_JOB_ACTIONS.start)).toBe(false)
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
    expect(report).toHaveBeenCalledWith(pageId, -1, {
      state: DOWNLOAD_STATES.cancelled,
    }),
  )
  await job.retry(0, click)
  expect(ready).toHaveBeenLastCalledWith(pageId, -1, true)
  expect(action(-1, FILE_JOB_ACTIONS.start)).toBe(true)
  await vi.waitFor(() =>
    expect(job.items.value[0]?.state.status).toBe(FILE_JOB_STATES.complete),
  )
  expect(action(-2, FILE_JOB_ACTIONS.cancel)).toBe(true)
  expect(action(-2, FILE_JOB_ACTIONS.start)).toBe(false)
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
  expect(action(-1, FILE_JOB_ACTIONS.start)).toBe(false)
})

test('a remote cancellation reserves the next GIF until the old save settles', async ({
  onTestFinished,
}) => {
  const scope = effectScope()

  onTestFinished(() => scope.stop())
  const saving = createDeferred<void>()

  save.mockReturnValueOnce(saving.promise)
  const job = scope.run(() => useFileJobRunner())!

  await mount()
  expect(action(-1, FILE_JOB_ACTIONS.start)).toBe(true)
  expect(action(-1, FILE_JOB_ACTIONS.cancel)).toBe(true)
  expect(action(-2, FILE_JOB_ACTIONS.start)).toBe(true)
  expect(save).toHaveBeenCalledOnce()
  saving.resolve()
  await vi.waitFor(() =>
    expect(job.items.value[1]?.state.status).toBe(FILE_JOB_STATES.complete),
  )
  expect(save).toHaveBeenCalledTimes(2)
  expect(report).toHaveBeenCalledOnce()
  expect(job.items.value[0]?.state.status).toBe(FILE_JOB_STATES.cancelled)
})

test('a late cancellation cannot settle a retry of the same GIF', async ({
  onTestFinished,
}) => {
  const scope = effectScope()

  onTestFinished(() => scope.stop())
  const saving = createDeferred<void>()

  save.mockReturnValueOnce(saving.promise)
  const job = scope.run(() => useFileJobRunner())!

  await mount()
  expect(action(-1, FILE_JOB_ACTIONS.start)).toBe(true)
  expect(action(-1, FILE_JOB_ACTIONS.cancel)).toBe(true)
  expect(action(-1, FILE_JOB_ACTIONS.retry)).toBe(true)
  expect(action(-1, FILE_JOB_ACTIONS.start)).toBe(true)
  saving.reject(new Error('cancelled'))
  await vi.waitFor(() =>
    expect(job.items.value[0]?.state.status).toBe(FILE_JOB_STATES.complete),
  )
  expect(report).toHaveBeenCalledOnce()
})
