import { expect, test, vi } from 'vitest'
import { createBookmarkAccountLoader } from '~/features/bookmarks/utils/accountLoader'

const getAll = vi.hoisted(() => vi.fn())

vi.mock('~/features/bookmarks/utils/repository', () => ({
  async openLibrary() {
    return {
      getAll,
    }
  },
}))
test('a notification during a viewer switch retains the new selection and discards stale metadata', async () => {
  const loader = createBookmarkAccountLoader()
  const apply = vi.fn()
  const accounts = [{ viewerId: '1' }, { viewerId: '2' }]
  const delayed = Promise.withResolvers<typeof accounts>()

  getAll.mockReturnValueOnce(delayed.promise).mockResolvedValue(accounts)
  loader.select('1')
  const old = loader.load(apply)

  await Promise.resolve()

  loader.select('2')
  const change = loader.load(apply)

  await loader.load(apply)
  delayed.resolve(accounts)
  await Promise.all([old, change])
  expect(apply).toHaveBeenCalledExactlyOnceWith(
    accounts,
    accounts[1],
    undefined,
  )
})

test('notifications preserve a pending author command without falling back to another account', async () => {
  const loader = createBookmarkAccountLoader()
  const apply = vi.fn()
  const accounts = [{ viewerId: '1' }]

  getAll.mockResolvedValue(accounts)
  loader.select('2', 'example')
  await Promise.all([loader.load(apply), loader.load(apply)])
  expect(apply).toHaveBeenCalledExactlyOnceWith(accounts, undefined, 'example')
})

test.each(['switch', 'dispose'])(
  'ignores obsolete account read failures after %s',
  async action => {
    const loader = createBookmarkAccountLoader()
    const apply = vi.fn()
    const delayed = Promise.withResolvers<never>()

    getAll.mockReturnValueOnce(delayed.promise)
    const old = loader.load(apply)

    await Promise.resolve()

    if (action === 'switch') {
      loader.select('2')
    } else {
      loader.dispose()
    }

    delayed.reject(new Error('obsolete'))
    await expect(old).resolves.toBeUndefined()
    expect(apply).not.toHaveBeenCalled()
  },
)
test('propagates current account failures', async () => {
  getAll.mockRejectedValueOnce(new Error('offline'))
  await expect(createBookmarkAccountLoader().load(vi.fn())).rejects.toThrow(
    'offline',
  )
})

test.each(['notify', 'recover', 'switch', 'removed'])(
  'preserves an explicit viewer after a finished author lookup (%s)',
  async mode => {
    const loader = createBookmarkAccountLoader()
    const first = { viewerId: '1' }
    const target = { viewerId: '2' }

    getAll.mockResolvedValue([first])
    loader.select('2', 'author')
    const apply = vi.fn()

    await loader.load(apply)
    expect(loader.hasSelection()).toBe(true)

    if (mode === 'switch') {
      loader.select('1')
    }

    if (mode === 'recover' || mode === 'removed') {
      getAll.mockResolvedValue([first, target])
    }

    await loader.load(apply)

    expect(apply.mock.lastCall?.slice(1)).toEqual([
      mode === 'switch' ? first : mode === 'notify' ? undefined : target,
      mode === 'switch' ? undefined : 'author',
    ])

    if (mode === 'removed') {
      getAll.mockResolvedValue([first])
    }

    await loader.load(apply)
    expect(apply.mock.lastCall?.slice(1)).toEqual([
      mode === 'switch' ? first : mode === 'recover' ? target : undefined,
      mode === 'notify' ? 'author' : undefined,
    ])
  },
)
