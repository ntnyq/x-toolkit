import { beforeEach, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { useFileJobRunner } from '../../features/file-jobs/useFileJobRunner'

const { read, save, contains, request } = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  contains: vi.fn(),
  request: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { permissions: { contains, request } },
}))
vi.mock('../../features/file-jobs/fileJob', () => ({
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
const trusted: Partial<MouseEvent> = { isTrusted: true }
const click = trusted as MouseEvent

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', {})
  vi.stubGlobal('onMounted', (fn: typeof mount) => {
    mount = fn
  })
  read.mockResolvedValue({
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
    const granted = Promise.withResolvers<boolean>()

    contains.mockReturnValue(granted.promise)
    scope.run(() => useFileJobRunner('gif'))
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

  scope.run(() => useFileJobRunner('image'))
  const pending = mount()

  hide()
  await pending
  expect(contains).not.toHaveBeenCalled()
  scope.stop()
})
test('manual cancellation stops later rows and allows a trusted retry', async ({
  onTestFinished,
}) => {
  const scope = effectScope()

  onTestFinished(() => scope.stop())
  contains.mockResolvedValue(false)
  const job = scope.run(() => useFileJobRunner('gif'))

  expect.assert(job)
  await mount()
  await job.start({ isTrusted: false } as MouseEvent)
  expect(request).not.toHaveBeenCalled()
  save.mockImplementationOnce(
    (_item, _settings, _force, signal: AbortSignal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      ),
  )
  const pending = job.start(click)

  expect(request).toHaveBeenCalledOnce()
  await Promise.resolve()
  job.cancelJob()
  await pending
  expect(job.items.value.map(row => row.state.status)).toEqual([
    'cancelled',
    'pending',
  ])
  await job.retry(0, click)
  await job.start(click)
  expect(job.items.value.map(row => row.state.status)).toEqual([
    'complete',
    'complete',
  ])
  expect(save).toHaveBeenCalledTimes(3)
})
test('a duplicate is forced only on a trusted retry of that row', async ({
  onTestFinished,
}) => {
  const scope = effectScope()

  onTestFinished(() => scope.stop())
  save
    .mockResolvedValueOnce({ status: 'duplicate' })
    .mockRejectedValueOnce(new Error('Failed'))
  const job = scope.run(() => useFileJobRunner('image'))

  expect.assert(job)
  await mount()
  expect(job.items.value.map(row => row.state.status)).toEqual([
    'duplicate',
    'failed',
  ])
  await job.retry(0, click)
  await job.retry(1, click)
  expect(save.mock.calls.map(call => call[2])).toEqual([
    false,
    false,
    true,
    false,
  ])
})
