import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { effectScope, onScopeDispose, shallowRef } from 'vue'
import { useCurrentTabMedia } from '../../entrypoints/popup/useCurrentTabMedia'
import { stubGlobals } from '../helpers/globals'

const tabs = vi.hoisted(() => ({
  query: vi.fn(),
  reload: vi.fn(),
  sendMessage: vi.fn(),
}))

const timer = vi.hoisted(() => ({
  pause: vi.fn(),
  resume: vi.fn(),
  poll: vi.fn(),
}))

vi.mock('@vueuse/core', async importOriginal => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useIntervalFn(callback: () => Promise<void>) {
    timer.poll.mockImplementation(callback)

    return timer
  },
}))

vi.mock('#imports', () => ({
  browser: { tabs },
}))

function createPopup() {
  let mount!: () => Promise<void>

  stubGlobals({
    shallowRef,
    onScopeDispose,
    onMounted(fn: typeof mount) {
      mount = fn
    },
  })
  const scope = effectScope()
  const state = scope.run(() => useCurrentTabMedia())

  expect.assert(state)

  return {
    mount,
    scope,
    state,
  }
}

test('the popup keeps usable posts and disconnects only when the snapshot itself is invalid', async ({
  onTestFinished,
}) => {
  tabs.query.mockResolvedValue([{ id: 1, url: 'https://x.com/home' }])
  tabs.sendMessage
    .mockReset()
    .mockResolvedValueOnce({
      captureReady: true,
      posts: [
        { id: 'invalid' },
        { id: '123', media: [null, { hasHls: true }] },
      ],
    })
    .mockResolvedValueOnce({ posts: null })

  const { mount, scope, state } = createPopup()

  onTestFinished(() => scope.stop())
  await mount()
  expect(state.isDisconnected.value).toBe(false)
  expect(state.snapshot.value).toStrictEqual({
    captureReady: true,
    posts: [
      {
        id: '123',
        text: '',
        media: [{ id: 'auto-1', hasHls: true, variants: [] }],
      },
    ],
  })

  await state.refresh()
  expect(state.isDisconnected.value).toBe(true)
  expect(state.isOutsideX.value).toBe(false)
  expect(state.snapshot.value.posts).toHaveLength(0)
})

test.each(['query', 'sendMessage'])(
  'stops applying tab updates after disposal during %s',
  async stage => {
    const pending = createDeferred<unknown>()
    const active = [{ id: 1, url: 'https://x.com/home' }]

    tabs.query.mockResolvedValue(stage === 'query' ? pending.promise : active)
    tabs.sendMessage.mockReset().mockReturnValue(pending.promise)
    const { mount, scope, state } = createPopup()
    const loading = mount()

    await Promise.resolve()
    scope.stop()
    pending.resolve(
      stage === 'query' ? active : { posts: [], captureReady: true },
    )
    await loading
    expect(tabs.sendMessage).toHaveBeenCalledTimes(stage === 'query' ? 0 : 1)
    expect(state.snapshot.value.captureReady).toBe(false)
    expect(state.requestError.value).toBe('')
  },
)

test.each([
  ['https://x.com/Alice', 'alice'],
  ['https://x.com/Alice/with_replies', 'alice'],
  ['https://twitter.com/Alice/media', 'alice'],
  ['https://x.com/home', undefined],
  ['https://x.com/search?q=alice', undefined],
  ['https://x.com/alice/status/123', undefined],
  ['https://example.org/alice', undefined],
] as const)('resolves popup profile actions for %s', async (url, profile) => {
  tabs.query.mockResolvedValue([{ id: 1, url }])
  tabs.sendMessage.mockResolvedValue({ posts: [], captureReady: true })
  const { mount, scope, state } = createPopup()

  try {
    await mount()
    expect(state.profile.value).toBe(profile)
    expect(state.isOutsideX.value).toBe(url.startsWith('https://example.org/'))
  } finally {
    scope.stop()
  }
})

test('retry queries the tab again after a temporary failure', async ({
  onTestFinished,
}) => {
  tabs.query
    .mockReset()
    .mockRejectedValueOnce(new Error('busy'))
    .mockResolvedValue([{ id: 9, url: 'https://x.com/Alice' }])
  tabs.sendMessage
    .mockReset()
    .mockResolvedValue({ posts: [], captureReady: true })
  const { scope, mount, state } = createPopup()

  onTestFinished(() => scope.stop())
  await mount()
  expect(state.requestError.value).toBe('page.readFailed')
  expect(state.isOutsideX.value).toBe(false)
  expect(state.isDisconnected.value).toBe(false)
  await state.refresh()
  expect(tabs.query).toHaveBeenCalledTimes(2)
  expect(tabs.sendMessage).toHaveBeenCalledWith(9, { type: 'get-page-videos' })
  expect(state.profile.value).toBe('alice')
  expect(state.requestError.value).toBe('')
})

test('reload ignores late replies from the old document and recovers after rejection', async ({
  onTestFinished,
}) => {
  const pending = createDeferred<unknown>()

  tabs.query.mockResolvedValue([{ id: 7, url: 'https://x.com/home' }])
  tabs.sendMessage
    .mockReset()
    .mockRejectedValueOnce(new Error('disconnected'))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ posts: [], captureReady: true })
  tabs.reload
    .mockReset()
    .mockRejectedValueOnce(new Error('busy'))
    .mockResolvedValue(undefined)
  const { scope, mount, state } = createPopup()

  onTestFinished(() => scope.stop())
  await mount()
  await state.reloadTab()
  expect(state.isLoading.value).toBe(false)
  expect(state.isDisconnected.value).toBe(true)
  const late = state.refresh()

  await Promise.all([state.reloadTab(), state.reloadTab()])
  expect(tabs.reload).toHaveBeenCalledTimes(2)
  pending.resolve({ posts: null })
  await late
  expect(state.isDisconnected.value).toBe(false)
  expect(state.snapshot.value.captureReady).toBe(true)
})

test('only periodic reads request the observed snapshot, and reconnect forces a fresh scan', async ({
  onTestFinished,
}) => {
  tabs.query.mockResolvedValue([{ id: 4, url: 'https://x.com/home' }])
  tabs.sendMessage
    .mockReset()
    .mockResolvedValue({ posts: [], captureReady: true })
  const { scope, mount, state } = createPopup()

  onTestFinished(() => scope.stop())
  await mount()
  tabs.sendMessage.mockRejectedValueOnce(new Error('lost tab'))
  await timer.poll()
  await timer.poll()
  await state.refresh()
  const scan = { type: 'get-page-videos' }

  expect(tabs.sendMessage.mock.calls).toEqual([
    [4, scan],
    [4, { ...scan, poll: true }],
    [4, scan],
    [4, scan],
  ])
})
