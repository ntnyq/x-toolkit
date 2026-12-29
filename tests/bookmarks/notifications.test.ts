import { afterEach, expect, test, vi } from 'vitest'
import 'fake-indexeddb/auto'

afterEach(() => vi.unstubAllGlobals())

test('notifies other library pages after writes and clears, skipping unchanged or stale commits', async () => {
  const channel = new EventTarget()
  const postMessage = vi.fn()

  vi.stubGlobal('window', {})
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      postMessage = postMessage
      addEventListener = channel.addEventListener.bind(channel)
      removeEventListener = channel.removeEventListener.bind(channel)
    },
  )
  const { commit, createAccount, onLibraryChange } =
    await import('~/features/bookmarks/utils/repository')
  const refresh = vi.fn()
  const stop = onLibraryChange(refresh)
  const account = createAccount({ viewerId: '42', handle: 'alice' })
  const saved = await commit(account)

  expect(postMessage).toHaveBeenCalledExactlyOnceWith(null)
  expect(refresh).not.toHaveBeenCalled()
  await commit(saved)
  await expect(commit(account)).rejects.toThrow('changed')
  expect(postMessage).toHaveBeenCalledTimes(1)
  await commit(saved, [], [], new Map(), true)
  expect(postMessage).toHaveBeenCalledTimes(2)

  channel.dispatchEvent(new Event('message'))
  stop()
  channel.dispatchEvent(new Event('message'))
  expect(refresh).toHaveBeenCalledTimes(1)
})
