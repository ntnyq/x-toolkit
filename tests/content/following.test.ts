import { expect, test, vi } from 'vitest'
import { RELATIONSHIP_DIRECTIONS } from '~/features/relationships/constants/directory'
import {
  createFollowingScan,
  parseFollowingPage,
  readFollowingTotal,
} from '~/features/relationships/utils/following'
import {
  getFollowingSummary,
  readSnapshots,
  updateSnapshot,
} from '~/features/relationships/utils/followingStore'
import { runFollowing } from '~/features/relationships/utils/runFollowing'
import 'fake-indexeddb/auto'

const tabs = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  sendMessage: vi.fn(),
  remove: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { tabs },
}))

function page(ids: string[], cursor?: string, next?: string) {
  const url = new URL('https://x.com/i/api/graphql/test/Following')

  url.searchParams.set('variables', JSON.stringify({ userId: '1', cursor }))
  const entries: unknown[] = ids.map(id => ({
    entryId: `user-${id}`,
    content: {
      itemContent: {
        user_results: {
          result: {
            rest_id: id,
            core: { screen_name: `user${id}` },
            relationship_perspectives: {
              following: true,
              followed_by: id === '4' ? undefined : id === '3',
            },
          },
        },
      },
    },
  }))

  entries.push({ entryId: 'recommendation', content: { itemContent: {} } })
  const instructions: unknown[] = [{ entries }]

  if (next) {
    entries.push({ content: { cursorType: 'Bottom', value: next } })
  } else {
    instructions.push({
      type: 'TimelineTerminateTimeline',
      direction: 'Bottom',
    })
  }

  return parseFollowingPage(url, {
    data: { user: { result: { timeline_v2: { timeline: { instructions } } } } },
  })
}

test('a cancelled sync opens no tab and repeated empty pages cannot extend the timeout', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const viewer = { viewerId: '1', handle: 'owner' }
  let cursor: string | undefined
  let number = 0

  tabs.create.mockResolvedValue({ id: 7 })
  tabs.get.mockResolvedValue({})
  tabs.remove.mockResolvedValue(undefined)
  tabs.sendMessage.mockImplementation(async (_, { type, path }) => {
    if (type === 'check-following') {
      return true
    }

    if (path !== '/owner/following') {
      return {
        viewer,
        total: 2,
      }
    }

    const next = String(++number)
    const data = page([], cursor, next)

    cursor = next

    return {
      viewer,
      page: data,
    }
  })

  try {
    await expect(runFollowing(AbortSignal.abort(), vi.fn())).rejects.toThrow()
    expect(tabs.create).not.toHaveBeenCalled()
    const failure = vi.fn()
    const pending = runFollowing(controller.signal, vi.fn()).catch(failure)

    await vi.advanceTimersByTimeAsync(62_000)
    expect(failure).toHaveBeenCalledWith(new Error('Following sync timeout'))
    expect(tabs.remove).toHaveBeenCalledWith(7)
    await pending
  } finally {
    controller.abort()
    vi.useRealTimers()
  }
})

test('requires a complete cursor chain and classifies explicit relationships only', () => {
  const scan = createFollowingScan('1', 3)

  expect(scan(page(['2', '3'], undefined, 'next'))).toEqual({ count: 2 })
  expect(
    scan(page(['3', '4'], 'next')).complete?.map(item => item.status),
  ).toEqual([
    RELATIONSHIP_DIRECTIONS.outgoing,
    RELATIONSHIP_DIRECTIONS.mutual,
    RELATIONSHIP_DIRECTIONS.unknown,
  ])
  expect(() => scan(page([]))).toThrow()
})

test('rejects wrong owners, missing rows, cursor gaps and repeated continuations', () => {
  expect(() => createFollowingScan('5', 1)(page(['2']))).toThrow()
  expect(() => createFollowingScan('1', 2)(page(['2']))).toThrow()
  expect(() => createFollowingScan('1', 1)(page(['1']))).toThrow()
  expect(() => createFollowingScan('1', 1)(page(['2'], 'gap'))).toThrow()
  const scan = createFollowingScan('1', 2)

  scan(page(['2'], undefined, 'a'))
  expect(() => scan(page(['3'], 'a', 'a'))).toThrow()
  expect(parseFollowingPage(new URL('https://x.com'), {})).toEqual({
    kind: 'failed',
  })
})

test('accepts exact owner counts including zero and ignores abbreviated totals', () => {
  const profile = (following: unknown) =>
    readFollowingTotal({
      data: {
        user_result_by_screen_name: {
          result: { rest_id: '1', relationship_counts: { following } },
        },
      },
    })

  expect(profile(0)).toEqual({ kind: 'profile', id: '1', total: 0 })
  expect(profile('1K')).toBeUndefined()
})

test('keeps allowlists scoped to stable viewer and member IDs across renames and failed scans', async () => {
  const snapshot = {
    viewerId: '1',
    handle: 'owner',
    at: 1,
    members: createFollowingScan('1', 1)(page(['2'])).complete!,
  }

  await updateSnapshot('1', snapshot)
  await updateSnapshot('1', { id: '2', allow: true })
  await updateSnapshot('5', { ...snapshot, viewerId: '5', at: 2 })
  snapshot.members[0]!.handle = 'renamed'
  await updateSnapshot('1', snapshot)
  expect(() => createFollowingScan('1', 2)(page(['2']))).toThrow()
  expect((await readSnapshots()).map(item => item.allowed)).toEqual([
    [],
    [{ id: '2', handle: 'renamed' }],
  ])
  await updateSnapshot('1', { id: '2', allow: false })
  await updateSnapshot('5', null)
  expect(await readSnapshots()).toEqual([{ ...snapshot, allowed: [] }])
})

test('a slow settings tab cannot replace a newer following snapshot and its history', async () => {
  const viewerId = '789'
  const member = {
    id: '22',
    handle: 'example',
    status: RELATIONSHIP_DIRECTIONS.mutual,
  }
  const latest = { viewerId, handle: 'owner', at: 3, members: [member] }

  await updateSnapshot(viewerId, latest)
  await updateSnapshot(viewerId, { ...latest, at: 2, members: [] })
  expect(
    (await readSnapshots()).find(item => item.viewerId === viewerId),
  ).toEqual({
    ...latest,
    allowed: [],
  })
  await updateSnapshot(viewerId, null)
})

test.each([
  { total: 60, mutual: 36, outgoing: 24 },
  { total: 80, mutual: 59, outgoing: 21 },
])(
  'keeps counts stable through allowlist edits and resync for $total follows',
  async ({ total, mutual, outgoing }) => {
    const viewerId = String(1000 + total)
    const members = Array.from({ length: total }, (_, index) => ({
      id: String(index + 10),
      handle: `user${index}`,
      status:
        index < mutual
          ? RELATIONSHIP_DIRECTIONS.mutual
          : RELATIONSHIP_DIRECTIONS.outgoing,
    }))
    const scan = createFollowingScan(viewerId, total)

    expect(
      scan({
        kind: 'page',
        id: viewerId,
        next: 'more',
        end: false,
        members: members.slice(0, 50),
      }).count,
    ).toBe(50)
    const result = scan({
      kind: 'page',
      id: viewerId,
      cursor: 'more',
      end: true,
      members: members.slice(50),
    })
    const snapshot = {
      viewerId,
      handle: 'tester',
      at: 10,
      members: result.complete!,
    }
    const target = members.at(-1)!

    async function check(allowed: boolean) {
      const saved = (await readSnapshots()).find(
        item => item.viewerId === viewerId,
      )

      expect(saved?.members).toHaveLength(total)
      expect(saved?.allowed.map(item => item.id)).toEqual(
        allowed ? [target.id] : [],
      )
      const { counts, visible } = getFollowingSummary(saved)

      expect(counts).toEqual({ mutual, outgoing, unknown: 0 })
      expect(visible).toHaveLength(allowed ? outgoing - 1 : outgoing)
      expect(visible.some(item => item.id === target.id)).toBe(!allowed)
    }

    await updateSnapshot(viewerId, snapshot)
    await check(false)
    await updateSnapshot(viewerId, { id: target.id, allow: true })
    await check(true)
    await updateSnapshot(viewerId, {
      ...snapshot,
      at: 11,
      members: members.toReversed(),
    })
    await check(true)
    await updateSnapshot(viewerId, { id: target.id, allow: false })
    await check(false)
    await updateSnapshot(viewerId, { ...snapshot, at: 12 })
    await check(false)
    await updateSnapshot(viewerId, null)
  },
)

test('a repeated add from a stale settings tab cannot remove an exception after resync', async () => {
  const viewerId = '702'
  const member = {
    id: '22',
    handle: 'example',
    status: RELATIONSHIP_DIRECTIONS.outgoing,
  }
  const snapshot = { viewerId, handle: 'viewer', members: [member], at: 1 }
  const add = { id: member.id, allow: true }

  await updateSnapshot(viewerId, snapshot)
  await updateSnapshot(viewerId, add)
  await updateSnapshot(viewerId, { ...snapshot, at: 2, members: [] })
  await updateSnapshot(viewerId, add)
  await updateSnapshot(viewerId, { ...snapshot, at: 3 })
  const saved = (await readSnapshots()).find(item => item.viewerId === viewerId)

  expect(saved?.allowed).toEqual([{ id: member.id, handle: member.handle }])
  expect(getFollowingSummary(saved).visible).toEqual([])
  await updateSnapshot(viewerId, null)
})
