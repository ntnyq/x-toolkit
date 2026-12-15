import { expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { DOWNLOAD_REFRESH_INTERVAL_MS } from '../../features/downloads/constants'
import { createRuntimeMessaging } from '../helpers/runtimeMessaging'

test('media and history share a single client poller and action lock but isolate feedback', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers()
  const media = effectScope()
  const history = effectScope()

  onTestFinished(() => {
    media.stop()
    history.stop()
    vi.useRealTimers()
  })
  // VueUse chooses client-side sharing when the module is first loaded.
  vi.stubGlobal('window', {})
  vi.stubGlobal('document', {})
  const { browser, calls } = createRuntimeMessaging(() => ({
    ok: true,
    downloads: [],
  }))

  using _imports = vi.doMock('#imports', () => ({
    browser,
  }))
  const { useDownloadQueue } =
    await import('../../features/downloads/composables/useDownloadQueue')
  const first = media.run(() => useDownloadQueue(() => ['123']))
  const second = history.run(() => useDownloadQueue())

  expect.assert(first && second)
  await vi.advanceTimersByTimeAsync(DOWNLOAD_REFRESH_INTERVAL_MS)
  expect(calls).toHaveLength(2)
  const pause = first.performAction(42, 'pause')

  await second.clearHistory([7])
  await pause
  expect(calls.map(item => item['type'])).toEqual([
    'get-downloads',
    'get-downloads',
    'download-action',
    'get-downloads',
  ])
  expect(first.message.value).toBe('download.paused')
  expect(second.message.value).toBe('')
  history.stop()
  await vi.advanceTimersByTimeAsync(DOWNLOAD_REFRESH_INTERVAL_MS)
  expect(calls).toHaveLength(5)
  media.stop()
  await vi.advanceTimersByTimeAsync(DOWNLOAD_REFRESH_INTERVAL_MS)
  expect(calls).toHaveLength(5)
})
