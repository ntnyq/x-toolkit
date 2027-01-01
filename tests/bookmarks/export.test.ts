import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { exportBackup } from '~/features/bookmarks/utils/export'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { BlobSaveCancelledError } from '~/utils/download/blobSaveErrors'
import type { Account } from '~/schemas/bookmarks/model'

const { saveBlob, commit } = vi.hoisted(() => ({
  saveBlob: vi.fn(),
  commit: vi.fn(),
}))

vi.mock('~/utils/download/saveBlob', () => ({
  saveBlob,
}))
vi.mock('~/features/bookmarks/utils/backup', () => ({
  buildBackup: () => [new Blob(['1']), new Blob(['2'])],
}))
vi.mock('~/features/bookmarks/utils/repository', () => ({
  commit,
  async openLibrary() {
    return {
      async get() {
        return {
          revision: '1',
        }
      },
    }
  },
  withAccountLock(_id: string, operation: () => Promise<unknown>) {
    return operation()
  },
}))
const account: Account = {
  viewerId: '123',
  handle: 'alice',
  revision: '1',
  groups: [],
  runs: [],
  count: 0,
}

test('records a full backup only after both volumes finish in order', async () => {
  vi.clearAllMocks()
  const first = createDeferred<void>()
  const second = createDeferred<void>()

  saveBlob
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const pending = exportBackup(account, [], BOOKMARK_SCOPES.all)

  await vi.waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1))
  expect(saveBlob.mock.calls[0]?.[1]).toEqual({
    filename: expect.stringMatching(/-1-of-2\.json$/),
  })
  first.resolve()
  await vi.waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(2))
  expect(saveBlob.mock.calls[1]?.[1]).toEqual({
    filename: expect.stringMatching(/-2-of-2\.json$/),
  })
  expect(commit).not.toHaveBeenCalled()
  second.resolve()
  await pending
  expect(commit).toHaveBeenCalledWith(
    expect.objectContaining({ backup: expect.any(Number) }),
  )
})

test('a cancelled final volume leaves the previous backup record untouched', async () => {
  vi.clearAllMocks()
  saveBlob
    .mockResolvedValueOnce({ id: 1 })
    .mockRejectedValueOnce(new BlobSaveCancelledError())
  await expect(
    exportBackup(account, [], BOOKMARK_SCOPES.all),
  ).rejects.toBeInstanceOf(BlobSaveCancelledError)
  expect(commit).not.toHaveBeenCalled()
})
