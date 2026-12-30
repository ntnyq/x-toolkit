import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { collect, createControls } from '~/features/bookmarks/utils/collect'
import * as repository from '~/features/bookmarks/utils/repository'
import { openLibrary } from '~/features/bookmarks/utils/repository'
import 'fake-indexeddb/auto'
import type { Account } from '~/schemas/bookmarks/model'

const tabs = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
  sendMessage: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { tabs },
}))

const viewer = { viewerId: '321', handle: 'sample' }
const source = { ...viewer, path: '/i/history' as const }
const documentId = crypto.randomUUID()
const reply = { viewer, documentId, visible: true }
const page = { posts: [], unavailable: [], end: true, skipped: 0 }

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
  vi.stubGlobal('navigator', {
    locks: {
      request(_key: string, _opts: unknown, run: (lock: object) => unknown) {
        return run({})
      },
    },
  })
  tabs.create.mockResolvedValue({ id: 17 })
  tabs.get.mockResolvedValue({ status: 'complete' })
  tabs.remove.mockResolvedValue(undefined)
  await (await openLibrary()).clear('accounts')
})

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

async function tick() {
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0), {
    interval: 5,
  })
  await vi.advanceTimersByTimeAsync(500)
}

test('stopping before the first poll closes only a source that proves its run token', async () => {
  for (const current of [undefined, documentId]) {
    const controls = createControls()

    tabs.sendMessage.mockResolvedValue(current)
    const task = collect(source, controls, vi.fn())

    await vi.waitFor(() => expect(controls.tabId).toBe(17), { interval: 5 })
    controls.stopped = true
    await tick()
    await task
    expect(tabs.remove).toHaveBeenCalledTimes(current ? 1 : 0)
  }
})

test('a stop during initial navigation waits for the bridge to identify its tab', async () => {
  const controls = createControls()

  tabs.sendMessage
    .mockRejectedValueOnce(new Error('not ready'))
    .mockResolvedValue(documentId)
  const task = collect(source, controls, vi.fn())

  await vi.waitFor(() => expect(controls.tabId).toBe(17), { interval: 5 })
  controls.stopped = true
  await tick()
  expect(tabs.remove).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(500)
  await task
  expect(tabs.remove).toHaveBeenCalledWith(17)
})

test('holds an in-flight page until resume and rechecks the source before committing', async () => {
  const controls = createControls()
  const progress = vi.fn<(account: Account) => void>()

  tabs.sendMessage.mockImplementation(async (_tab, { type }) => {
    if (type === 'check-bookmarks') {
      return documentId
    }

    if (type === 'verify-bookmarks') {
      return reply
    }

    controls.paused = true

    return {
      ...reply,
      page,
    }
  })
  const task = collect(source, controls, progress)

  await tick()
  expect(progress).not.toHaveBeenCalled()
  await tick()
  expect(progress).not.toHaveBeenCalled()
  controls.paused = false
  await tick()
  await task
  expect(progress.mock.lastCall?.[0].runs[0]).toMatchObject({
    pages: 1,
    status: 'end',
  })
  expect(tabs.sendMessage.mock.calls.map(call => call[1].type)).toEqual([
    'read-bookmarks',
    'verify-bookmarks',
    'verify-bookmarks',
    'check-bookmarks',
  ])
})

test('a replaced source during pause interrupts the run without closing the replacement', async () => {
  const controls = createControls()
  const progress = vi.fn<(account: Account) => void>()
  const replacement = crypto.randomUUID()

  tabs.sendMessage
    .mockResolvedValueOnce(reply)
    .mockResolvedValueOnce({ ...reply, documentId: replacement })
    .mockResolvedValue(replacement)
  const task = collect(source, controls, progress)

  await tick()
  controls.paused = true
  await tick()
  controls.stopped = true

  if (vi.getTimerCount()) {
    await tick()
  }

  await task
  expect(progress.mock.lastCall?.[0].runs[0]?.status).toBe('interrupted')
  expect(tabs.remove).not.toHaveBeenCalled()
})

test('reports storage exhaustion when neither a page nor the final summary fits', async () => {
  const quota = new DOMException('quota', 'QuotaExceededError')

  vi.spyOn(repository, 'savePage').mockRejectedValueOnce(quota)
  vi.spyOn(repository, 'commit').mockRejectedValueOnce(quota)
  tabs.sendMessage
    .mockResolvedValueOnce({ ...reply, page })
    .mockResolvedValue(documentId)
  const progress = vi.fn()

  await Promise.all([
    expect(collect(source, createControls(), progress)).rejects.toThrow(
      'storage',
    ),
    tick(),
  ])
  expect(progress).not.toHaveBeenCalled()
  expect(tabs.remove).toHaveBeenCalledWith(17)
})

test('a failed final summary preserves the last committed page and reports a quota error', async () => {
  vi.spyOn(repository, 'commit').mockRejectedValueOnce(
    new DOMException('quota', 'QuotaExceededError'),
  )
  tabs.sendMessage
    .mockResolvedValueOnce({ ...reply, page })
    .mockResolvedValue(documentId)
  const progress = vi.fn()

  await Promise.all([
    expect(collect(source, createControls(), progress)).rejects.toThrow(
      'storage',
    ),
    tick(),
  ])
  const saved = await (await openLibrary()).get('accounts', viewer.viewerId)

  expect(saved?.runs[0]).toMatchObject({ pages: 1, status: 'interrupted' })
  expect(progress).toHaveBeenCalledExactlyOnceWith(saved)
})
