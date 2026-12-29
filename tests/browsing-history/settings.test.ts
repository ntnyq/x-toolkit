import { expect, test, vi } from 'vitest'
import * as vue from 'vue'
import { getDefaults } from '~/features/browsing-history/utils/repository'
import BrowsingHistorySettings from '~/features/preferences/components/BrowsingHistorySettings.vue'
import { stubGlobals } from '../helpers/globals'
import { setupComponent } from '../helpers/vueComponent'
import type { HistoryRequest } from '~/schemas/browsing-history/messages'

const runtime = vi.hoisted(() => ({
  id: 'toolkit',
  sendMessage: vi.fn<(request: HistoryRequest) => Promise<unknown>>(),
  onMessage: {
    addListener:
      vi.fn<
        (listener: (message: unknown, sender: { id: string }) => void) => void
      >(),
    removeListener: vi.fn(),
  },
}))

vi.mock('~/features/downloads/utils/downloadRecords', () => ({
  downloadRecords: { watch: vi.fn() },
}))
vi.mock('#imports', () => ({
  browser: { runtime },
}))
vi.mock('vue', async importOriginal => ({
  ...(await importOriginal<typeof vue>()),
  useSSRContext() {
    return {
      modules: new Set(),
    }
  },
}))

test('settings recount saved visits for the selected viewer without a reload or focus change', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers()
  const scope = vue.effectScope()

  onTestFinished(() => {
    scope.stop()
    vi.useRealTimers()
  })
  stubGlobals({
    computed: vue.computed,
    onScopeDispose: vue.onScopeDispose,
    shallowRef: vue.shallowRef,
    watch: vue.watch,
    window: new EventTarget(),
    location: new URL(
      'https://example.com/options.html?viewer=12#browsing-history',
    ),
  })
  const reader = {
    ...getDefaults({ viewerId: '12', handle: 'reader' }),
    enabled: true,
    connected: true,
  }
  let total = 4

  runtime.sendMessage.mockImplementation(async request => {
    if (request.type === 'visits-accounts') {
      return [{ ...reader }]
    }

    if (request.type === 'visits-count') {
      return total
    }

    throw new Error(request.type)
  })
  const settings = scope.run(() =>
    setupComponent<
      Record<string, never>,
      {
        count: vue.Ref<number>
        mode: vue.Ref<'cleanup' | undefined>
        expected: vue.Ref<number | undefined>
      }
    >(BrowsingHistorySettings, {}, vi.fn()),
  )

  expect.assert(settings)
  await vi.advanceTimersByTimeAsync(0)
  expect(settings.count.value).toBe(4)
  runtime.sendMessage.mockClear()

  function notify(viewerId: string, id = runtime.id) {
    for (const [listener] of runtime.onMessage.addListener.mock.calls) {
      listener({ type: 'visits-changed', change: 'visit', viewerId }, { id })
    }
  }

  total = 5
  notify('13')
  notify('12', 'other-extension')
  await vi.advanceTimersByTimeAsync(1000)
  expect(runtime.sendMessage).not.toHaveBeenCalled()
  notify('12')
  notify('12')
  await vi.advanceTimersByTimeAsync(1000)
  expect(runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
    type: 'visits-count',
    viewerId: '12',
    range: {},
  })
  expect(settings.count.value).toBe(5)

  settings.mode.value = 'cleanup'
  await vi.advanceTimersByTimeAsync(0)
  expect(settings.expected.value).toBe(5)
  total = 6
  notify('12')
  await vi.advanceTimersByTimeAsync(1000)
  expect(settings.expected.value).toBe(5)
  settings.mode.value = undefined
  await vi.advanceTimersByTimeAsync(0)
  expect(settings.count.value).toBe(6)
})
