import { expect, test, vi } from 'vitest'
import {
  commitBookmarkBatch,
  readBatchPreview,
} from '~/features/bookmarks/utils/batch'
import { createFilters } from '~/features/bookmarks/utils/query'
import { createAccount } from '~/features/bookmarks/utils/repository'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'

const { readRows, commit } = vi.hoisted(() => ({
  readRows: vi.fn(),
  commit: vi.fn(),
}))

vi.mock('~/features/bookmarks/utils/repository', async importOriginal => ({
  ...(await importOriginal<
    typeof import('~/features/bookmarks/utils/repository')
  >()),
  readRows,
  commit,
  withAccountLock: (_id: string, operation: () => Promise<void>) => operation(),
}))
test('preserves sorted selection and rejects ambiguous confirmation', async () => {
  const account = createAccount({ viewerId: '1', handle: 'author' })
  const selection = {
    ids: ['2', '3', '1'],
    selected: new Set(['1', '2']),
    range: BOOKMARK_SCOPES.selected,
    filters: createFilters(),
    search: '',
    savedCounts: new Map(),
  }

  readRows.mockResolvedValue([])
  expect(await readBatchPreview(account, selection)).toEqual([])
  expect(readRows).toHaveBeenCalledWith(account, ['2', '1'])
  selection.selected.add('4')
  await expect(readBatchPreview(account, selection)).rejects.toThrow('changed')
  await commitBookmarkBatch(account, [], ['1'])
  expect(commit).toHaveBeenCalledWith(account, [], ['1'])
})
