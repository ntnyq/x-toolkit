import { beforeEach, expect, test, vi } from 'vitest'
import { registerVisibilityService } from '~/features/visibility/background'

const { connect, run } = vi.hoisted(() => ({
  connect: vi.fn(),
  run: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: { id: 'extension', onConnect: { addListener: connect } },
  },
}))
vi.mock('~/features/visibility/utils/automatic', async importOriginal => ({
  ...(await importOriginal<
    typeof import('~/features/visibility/utils/automatic')
  >()),
  runAutomatic: run,
}))

const request = {
  snapshot: { author: 'Example', userId: '123', signals: { samples: [] } },
  limits: { posts: 150, replies: 10 },
}

function openPort(url = 'https://x.com/example', frameId = 0) {
  const listen = vi.fn()
  const stop = vi.fn()
  const port = {
    name: 'visibility-check',
    sender: { id: 'extension', url, frameId, tab: { id: 11, windowId: 9 } },
    disconnect: vi.fn(),
    postMessage: vi.fn(),
    onMessage: { addListener: listen },
    onDisconnect: { addListener: stop },
  }

  connect.mock.calls[0]![0](port)

  return {
    port,
    send: listen.mock.calls[0]?.[0],
    close: stop.mock.calls[0]?.[0],
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  registerVisibilityService()
})
test('rejects frames, unrelated URLs, mismatched authors and invalid limits', async () => {
  expect(openPort(undefined, 1).port.disconnect).toHaveBeenCalled()
  expect(
    openPort('https://example.org/example').port.disconnect,
  ).toHaveBeenCalled()
  const other = openPort('https://x.com/other')

  await other.send(request)
  expect(other.port.disconnect).toHaveBeenCalled()
  const invalid = openPort()

  await invalid.send({ ...request, limits: { posts: 501, replies: 10 } })
  expect(invalid.port.disconnect).toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
})
test('returns progress and results to the initiating profile in its own window', async () => {
  const job = openPort()

  run.mockImplementation(async (_snapshot, _signal, progress) => {
    progress('profile')

    return {
      samples: [],
    }
  })
  await job.send(request)
  expect(run).toHaveBeenCalledWith(
    request.snapshot,
    expect.any(AbortSignal),
    expect.any(Function),
    request.limits,
    9,
  )
  expect(job.port.postMessage.mock.calls).toEqual([
    [{ action: 'profile', parent: undefined }],
    [{ report: { samples: [] } }],
  ])
})
test('blocks duplicate runs and cancels when the profile disconnects', async () => {
  const job = openPort()
  const running = job.send(request)

  expect(openPort().port.disconnect).toHaveBeenCalled()
  job.close()
  await running
  expect(run.mock.calls[0]![1].aborted).toBe(true)
  expect(job.port.postMessage).not.toHaveBeenCalled()
  expect(openPort().send).toBeDefined()
})
