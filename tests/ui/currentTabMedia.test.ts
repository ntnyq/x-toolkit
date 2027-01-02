import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { effectScope, onScopeDispose, shallowRef } from 'vue'
import { useCurrentTabMedia } from '../../entrypoints/popup/useCurrentTabMedia'
import { stubGlobals } from '../helpers/globals'

const tabs = vi.hoisted(() => ({
  query: vi.fn(),
  sendMessage: vi.fn(),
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
