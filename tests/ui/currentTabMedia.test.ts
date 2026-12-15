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
test.each(['query', 'sendMessage'])(
  'stops applying tab updates after disposal during %s',
  async stage => {
    let mount!: () => Promise<void>

    stubGlobals({
      shallowRef,
      onScopeDispose,
      onMounted(fn: typeof mount) {
        mount = fn
      },
    })
    const scope = effectScope()
    const pending = Promise.withResolvers<unknown>()
    const active = [{ id: 1, url: 'https://x.com/home' }]

    tabs.query.mockResolvedValue(stage === 'query' ? pending.promise : active)
    tabs.sendMessage.mockReset().mockReturnValue(pending.promise)
    const state = scope.run(() => useCurrentTabMedia())

    expect.assert(state)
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
