import { expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import { useBookmarkAccounts } from '~/features/bookmarks/composables/useBookmarkAccounts'

const { getAll, subscribe } = vi.hoisted(() => ({
  getAll: vi.fn(),
  subscribe: vi.fn(),
}))

vi.mock('~/features/bookmarks/utils/repository', () => ({
  async openLibrary() {
    return {
      getAll,
    }
  },
  onLibraryChange: subscribe,
}))
test.each([true, false])(
  'binds the initial target before the first notification (present %s)',
  async present => {
    const first = { viewerId: '111' }
    const requested = { viewerId: '222' }

    getAll.mockResolvedValue(present ? [first, requested] : [first])
    vi.stubGlobal('location', {
      hash: '#@example:222',
      pathname: '/bookmark-library.html',
    })
    vi.stubGlobal('history', { replaceState: vi.fn() })
    const publish = vi.fn()
    const release = vi.fn()

    subscribe.mockImplementation(callback => {
      callback()

      return release
    })
    const scope = effectScope()

    try {
      const accounts = scope.run(() =>
        useBookmarkAccounts({
          isPrivate: false,
          showError: vi.fn(),
          updateLinks: vi.fn(),
          publish,
        }),
      )!

      await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1))
      expect(publish).toHaveBeenCalledWith(
        present ? requested : undefined,
        'example',
      )
      await accounts.load()
      expect(publish).toHaveBeenLastCalledWith(
        present ? requested : undefined,
        present ? undefined : 'example',
      )
      expect(accounts.isAccountMissing.value).toBe(!present)
    } finally {
      scope.stop()
    }

    expect(release).toHaveBeenCalledOnce()
  },
)
