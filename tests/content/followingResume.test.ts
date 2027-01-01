import { afterEach, expect, test, vi } from 'vitest'
import { DEFAULT_SYNC_PREFERENCES } from '~/features/relationships/constants/syncPreferences'
import {
  readSnapshots,
  readSyncPages,
  readSyncProgress,
  removeSyncProgress,
  saveSyncProgress,
  updateSnapshot,
} from '~/features/relationships/services/followingStore'
import { runFollowing } from '~/features/relationships/services/runFollowing'
import { getContinuationUrl } from '~/features/relationships/utils/continuation'
import 'fake-indexeddb/auto'
import type { FollowingJob } from '~/features/relationships/schemas/job'
import type { FollowingPage } from '~/features/relationships/utils/following'

const tabs = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  sendMessage: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { tabs },
}))
const viewer = { viewerId: '1', handle: 'owner' }
const preferences = { ...DEFAULT_SYNC_PREFERENCES, autoClose: false }
const job: FollowingJob = {
  id: crypto.randomUUID(),
  state: 'paused',
  count: 2,
  total: 3,
  preferences,
  startedAt: Date.now(),
  viewer,
}

function page(id: string, cursor?: string, next?: string): FollowingPage {
  return {
    kind: 'page',
    id: '1',
    cursor,
    next,
    end: !next,
    members: [{ id, handle: `user${id}`, status: 'outgoing' }],
  }
}

const pages = [page('2', undefined, 'old'), page('3', 'old', 'saved')]

afterEach(async () => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  await removeSyncProgress(job.id)
  await updateSnapshot('1', null)
})

test('stores ordered pages separately and retires them when the complete list commits', async () => {
  await saveSyncProgress(
    {
      ...job,
      count: 1,
      stage: { tabId: 3, path: '/owner/following', warnAt: 1 },
    },
    pages.slice(0, 1),
  )
  await saveSyncProgress(job, pages.slice(1))
  expect((await readSyncProgress())?.count).toBe(2)
  expect((await readSyncProgress())?.stage).toBeUndefined()
  expect(await readSyncPages(job.id)).toEqual(pages)
  expect(await readSnapshots()).toEqual([])
  await removeSyncProgress(crypto.randomUUID())
  expect(await readSyncProgress()).toBeDefined()
  await updateSnapshot('1', {
    ...viewer,
    at: Date.now(),
    members: [...pages, page('4', 'saved')].flatMap(item => item.members),
  })
  expect(await readSyncProgress()).toBeUndefined()
  expect((await readSnapshots())[0]?.members).toHaveLength(3)
  await saveSyncProgress({ ...job, count: 0 })
  expect(await readSyncPages(job.id)).toEqual([])
  await updateSnapshot('1', null)
  expect(await readSyncProgress()).toBeUndefined()
})

function resume(first: FollowingPage, last: FollowingPage, total = 3) {
  tabs.create.mockResolvedValue({ id: 4 })
  tabs.get.mockResolvedValue({})
  tabs.update.mockResolvedValue({})
  tabs.sendMessage
    .mockResolvedValueOnce({ viewer })
    .mockResolvedValueOnce({ viewer, total })
    .mockResolvedValueOnce({ viewer, pages: [first] })
    .mockResolvedValueOnce({ viewer, pages: [last] })
  const progress = vi.fn()
  const save = vi.fn()
  const result = runFollowing({
    signal: new AbortController().signal,
    onProgress: progress,
    preferences,
    checkpoint: { job, pages },
    save,
  })

  return {
    result,
    progress,
    save,
  }
}

test('resumes at the saved cursor after validating a fresh first page without resetting progress', async () => {
  const last = page('4', 'saved')
  const { result, progress, save } = resume(page('2', undefined, 'fresh'), last)

  expect((await result).members.map(item => item.id)).toEqual(['2', '3', '4'])
  expect(progress.mock.calls).toEqual([[3, 3]])
  expect(save.mock.calls).toEqual([[3, 3, [last]]])
  expect(tabs.sendMessage).toHaveBeenLastCalledWith(
    4,
    expect.objectContaining({
      continuation: { viewer, from: 'fresh', next: 'saved' },
    }),
  )
})

test('rejects a changed count, changed first page or invalid continuation', async () => {
  const first = page('2', undefined, 'fresh')
  const last = page('4', 'saved')

  await expect(resume(first, last, 4).result).rejects.toThrow('count changed')
  tabs.sendMessage.mockReset()
  await expect(
    resume(page('5', undefined, 'fresh'), last).result,
  ).rejects.toThrow('list changed')
  tabs.sendMessage.mockReset()
  await expect(resume(first, page('4', 'unexpected')).result).rejects.toThrow(
    'continuation',
  )
})

test('stops before navigating to the list when the signed-in account changed', async () => {
  tabs.create.mockResolvedValue({ id: 4 })
  tabs.get.mockResolvedValue({})
  tabs.sendMessage.mockResolvedValue({ viewer: { ...viewer, viewerId: '5' } })
  const save = vi.fn()

  await expect(
    runFollowing({
      signal: new AbortController().signal,
      onProgress: vi.fn(),
      preferences,
      checkpoint: { job, pages },
      save,
    }),
  ).rejects.toThrow('account changed')
  expect(tabs.update).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

test('recovers a terminal page saved just before the snapshot transaction', async () => {
  tabs.create.mockResolvedValue({ id: 4 })
  tabs.get.mockResolvedValue({})
  tabs.update.mockResolvedValue({})
  tabs.sendMessage
    .mockResolvedValueOnce({ viewer })
    .mockResolvedValueOnce({ viewer, total: 3 })
    .mockResolvedValueOnce({ viewer, pages: [page('2', undefined, 'fresh')] })
  const result = await runFollowing({
    signal: new AbortController().signal,
    onProgress: vi.fn(),
    preferences,
    checkpoint: {
      job: { ...job, count: 3 },
      pages: [...pages, page('4', 'saved')],
    },
  })

  expect(result.members.map(item => item.id)).toEqual(['2', '3', '4'])
  expect(tabs.sendMessage).toHaveBeenCalledTimes(3)
})

test('limits cursor substitution to the matching native following query and viewer', () => {
  vi.stubGlobal(
    'location',
    new URL('https://x.com/owner/following#xtk-following'),
  )
  const continuation = { viewer, from: 'fresh', next: 'saved+/=' }
  const url = new URL(
    'https://x.com/i/api/graphql/query/Following?features=keep',
  )

  url.searchParams.set(
    'variables',
    JSON.stringify({ userId: '1', count: 50, cursor: 'fresh' }),
  )
  const next = new URL(getContinuationUrl(url.href, continuation)!)

  expect(next.searchParams.get('features')).toBe('keep')
  expect(JSON.parse(next.searchParams.get('variables')!)).toEqual({
    userId: '1',
    count: 50,
    cursor: 'saved+/=',
  })
  expect(
    getContinuationUrl(
      url.href.replace('Following', 'Followers'),
      continuation,
    ),
  ).toBeUndefined()
  expect(
    getContinuationUrl(url.href.replace('x.com', 'example.com'), continuation),
  ).toBeUndefined()
  expect(
    getContinuationUrl(url.href.replace('x.com', 'other@x.com'), continuation),
  ).toBeUndefined()
  expect(
    getContinuationUrl(url.href, { ...continuation, from: 'wrong' }),
  ).toBeUndefined()
  expect(
    getContinuationUrl(url.href, {
      ...continuation,
      viewer: { ...viewer, viewerId: '2' },
    }),
  ).toBeUndefined()
})
