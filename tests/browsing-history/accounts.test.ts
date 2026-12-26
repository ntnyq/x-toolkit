import { expect, test, vi } from 'vitest'
import { computed, effectScope, onScopeDispose, shallowRef, watch } from 'vue'
import { useHistoryAccounts } from '~/features/browsing-history/composables/useHistoryAccounts'
import { getDefaults } from '~/features/browsing-history/utils/repository'
import { stubGlobals } from '../helpers/globals'

const sendMessage = vi.hoisted(() => vi.fn())

vi.mock('#imports', () => ({
  browser: {
    runtime: {
      sendMessage,
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}))

test('settings replace a missing selection with the only connected account and preserve saved selections', async ({
  onTestFinished,
}) => {
  const scope = effectScope()
  const reader = {
    ...getDefaults({ viewerId: '12', handle: 'reader' }),
    connected: true,
  }
  const other = {
    ...getDefaults({ viewerId: '13', handle: 'other' }),
    connected: true,
  }

  onTestFinished(() => scope.stop())
  stubGlobals({
    computed,
    onScopeDispose,
    shallowRef,
    watch,
    location: new URL(
      'https://example.com/options.html?viewer=11#browsing-history',
    ),
    history: { replaceState: vi.fn() },
    window: new EventTarget(),
  })

  sendMessage.mockResolvedValue([])
  const settings = scope.run(() => useHistoryAccounts({ isSettingsPage: true }))

  expect.assert(settings)
  await settings.refresh()
  expect(settings.account.value).toBeUndefined()
  sendMessage.mockResolvedValue([reader, other])
  await settings.refresh()
  expect(settings.account.value).toBeUndefined()
  sendMessage.mockResolvedValue([reader])
  await settings.refresh()
  expect(settings.account.value).toEqual(reader)
  sendMessage.mockResolvedValue([{ ...reader, connected: false }, other])
  await settings.refresh()
  expect(settings.viewerId.value).toBe(reader.viewerId)

  const timeline = scope.run(() => useHistoryAccounts())

  expect.assert(timeline)
  await timeline.refresh()
  expect(timeline.viewerId.value).toBe('11')
})
