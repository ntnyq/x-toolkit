import { expect, test, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { useBookmarkQuery } from '~/features/bookmarks/composables/useBookmarkQuery'
import {
  createAccount,
  queryLibrary,
  readRows,
} from '~/features/bookmarks/utils/repository'

vi.mock('~/features/bookmarks/utils/media', () => ({
  readLinks: vi.fn(),
}))

vi.mock('~/features/bookmarks/utils/repository', async importOriginal => ({
  ...(await importOriginal<
    typeof import('~/features/bookmarks/utils/repository')
  >()),
  queryLibrary: vi.fn(),
  readRows: vi.fn(),
}))

test('a late query cannot replace newer results or start another page read', async () => {
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  const first =
    Promise.withResolvers<Awaited<ReturnType<typeof queryLibrary>>>()
  const onError = vi.fn()
  const scope = effectScope()
  const library = scope.run(() =>
    useBookmarkQuery({ onError, isCollecting: () => false }),
  )!
  const account = createAccount({ viewerId: '1', handle: 'test' })
  const counts = new Map([['all', 1]])

  vi.mocked(readRows).mockResolvedValue([])
  vi.mocked(queryLibrary)
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue({ ids: ['2'], counts })

  try {
    library.owner.value = account
    await nextTick()
    const signal = vi.mocked(queryLibrary).mock.calls[0]![3]

    library.filters.query = 'newer'
    await nextTick()
    await nextTick()
    expect(signal?.aborted).toBe(true)
    expect(library.isQueryReady.value).toBe(true)
    first.resolve({ ids: ['1'], counts: new Map() })
    await first.promise
    await nextTick()
    expect(library.ids.value).toEqual(['2'])
    expect(library.counts.value).toEqual(counts)
    expect(readRows).toHaveBeenCalledExactlyOnceWith(account, ['2'])
    expect(onError).not.toHaveBeenCalled()
  } finally {
    scope.stop()
  }
})
