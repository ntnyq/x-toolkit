import { afterEach, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { usePlayerPreferences } from '../../features/preferences/composables/usePlayerPreferences'

const storage = vi.hoisted(() => ({
  local: { get: vi.fn(), set: vi.fn() },
  onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { storage },
}))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

test('merges changes during startup, debounces volume pairs and unsubscribes on disposal', async () => {
  vi.useFakeTimers()
  storage.local.get.mockResolvedValue({
    'player.enabled': false,
    'player.defaultRate': 1.75,
  })
  const scope = effectScope()
  const settings = scope.run(usePlayerPreferences)
  const change = storage.onChanged.addListener.mock.calls[0]?.[0]

  change({ 'player.enabled': { newValue: true } }, 'local')
  await Promise.resolve()
  expect(settings?.isReady.value).toBe(true)
  expect(settings?.preferences.value).toMatchObject({
    enabled: true,
    defaultRate: 1.75,
  })
  settings?.remember({ volume: 0.7, muted: false })
  settings?.remember({ volume: 0.4, muted: true })
  change({ 'player.loopVideo': { newValue: true } }, 'local')
  expect(settings?.volume.value).toEqual({ volume: 0.4, muted: true })
  vi.advanceTimersByTime(150)
  expect(storage.local.set).toHaveBeenCalledExactlyOnceWith({
    'player.volume': { volume: 0.4, muted: true },
  })
  scope.stop()
  expect(storage.onChanged.removeListener).toHaveBeenCalledWith(change)
})
test('keeps applied preferences on write failure and reports the error', async () => {
  storage.local.get.mockResolvedValue({})
  storage.local.set.mockRejectedValueOnce(new Error('storage'))
  const scope = effectScope()
  const settings = scope.run(usePlayerPreferences)

  await Promise.resolve()
  await settings?.save('enabled', true)
  expect(settings?.hasError.value).toBe(true)
  expect(settings?.preferences.value.enabled).toBe(false)
  scope.stop()
})
