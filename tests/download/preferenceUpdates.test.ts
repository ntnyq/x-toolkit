import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { effectScope, onScopeDispose, readonly, shallowRef } from 'vue'
import { stubGlobals } from '../helpers/globals'

test('storage changes override an in-flight snapshot with normalized values and unsubscribe on disposal', async () => {
  const pending = createDeferred<boolean>()
  const watchers = new Map<string, (value: unknown) => void>()
  const storage = {
    setItem: vi.fn(),
    getItems: vi.fn(async (items: { key: string }[]) => {
      const saveAs = await pending.promise

      return items.map(({ key }) => ({
        key,
        value:
          key === 'local:saveAs'
            ? saveAs
            : key === 'local:quality'
              ? '720p'
              : undefined,
      }))
    }),
    defineItem(key: string) {
      return {
        key,
        watch(fn: (value: unknown) => void) {
          watchers.set(key, fn)

          return () => watchers.delete(key)
        },
      }
    },
  }

  using _imports = vi.doMock('#imports', () => ({
    browser: { storage },
    storage,
  }))
  stubGlobals({ shallowRef, readonly, onScopeDispose })
  const { useDownloadPreferences } =
    await import('../../features/preferences/composables/useDownloadPreferences')
  const scope = effectScope()
  const state = scope.run(() => useDownloadPreferences())

  expect.assert(state)
  const { saveDownloadPreference } =
    await import('../../features/preferences/utils/downloadPreferences')

  await saveDownloadPreference('useNewUi', true)
  await saveDownloadPreference('concurrency', -1)
  await saveDownloadPreference('quality', '720p')
  await saveDownloadPreference('gifDownloadFormat', 'other')
  expect(storage.setItem.mock.calls).toEqual([
    ['local:useNewUi', true],
    ['local:concurrency', 3],
    ['local:quality', '720p'],
    ['local:gifDownloadFormat', 'mp4'],
  ])
  expect(storage.getItems).toHaveBeenCalledTimes(1)
  expect(storage.getItems.mock.calls[0]?.[0].map(item => item.key)).toEqual([
    ...watchers.keys(),
  ])
  watchers.get('local:saveAs')?.('false')
  watchers.get('local:concurrency')?.(6)
  watchers.get('local:mixedMediaPriority')?.('photo')
  pending.resolve(true)
  await vi.waitFor(() => expect(state.isReady.value).toBe(true))
  expect(state.preferences.value).toMatchObject({
    saveAs: false,
    quality: '720p',
    concurrency: 6,
    mixedMediaPriority: 'photo',
  })
  watchers.get('local:mixedMediaPriority')?.('all')
  expect(state.preferences.value.mixedMediaPriority).toBe('all')
  watchers.get('local:mixedMediaPriority')?.(null)
  expect(state.preferences.value.mixedMediaPriority).toBe('video')
  watchers.get('local:saveAs')?.(true)
  expect(state.preferences.value.saveAs).toBe(true)
  watchers.get('local:saveAs')?.('false')
  expect(state.preferences.value.saveAs).toBe(false)
  scope.stop()
  expect(watchers.size).toBe(0)
})

test('post bar updates use the existing key and supersede stale layout reads', async () => {
  const pending = createDeferred<unknown>()
  const watchers = new Map<string, (value: unknown) => void>()
  const storage = {
    defineItem(key: string) {
      return {
        getValue: () => pending.promise,
        watch(fn: (value: unknown) => void) {
          watchers.set(key, fn)

          return () => watchers.delete(key)
        },
      }
    },
  }

  using _imports = vi.doMock('#imports', () => ({
    storage,
  }))
  stubGlobals({ shallowRef, readonly, onScopeDispose })
  const { usePostBarPreferences } =
    await import('../../features/preferences/composables/usePostBarPreferences')
  const scope = effectScope()
  const state = scope.run(() => usePostBarPreferences())

  expect.assert(state)
  expect([...watchers.keys()]).toEqual(['local:postBar'])
  watchers.get('local:postBar')?.({
    order: ['reader', 'download'],
    reader: 'menu',
  })
  pending.resolve({ reader: false })
  await pending.promise
  expect(state.isReady.value).toBe(true)
  expect(state.postBar.value.order.slice(0, 2)).toEqual(['reader', 'download'])
  expect(state.postBar.value.reader).toBe('menu')
  watchers.get('local:postBar')?.(null)
  expect(state.postBar.value.reader).toBe(true)
  scope.stop()
  expect(watchers.size).toBe(0)
})
