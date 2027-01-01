import * as v from 'valibot'
import { afterEach, expect, test, vi } from 'vitest'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { RELATIONSHIP_DIRECTIONS } from '~/features/relationships/constants/directory'
import { DEFAULT_SYNC_PREFERENCES } from '~/features/relationships/constants/syncPreferences'
import { SyncPreferencesSchema } from '~/features/relationships/schemas/syncPreferences'
import {
  getFollowingSummary,
  readSnapshots,
  updateSnapshot,
} from '~/features/relationships/services/followingStore'
import {
  runFollowing,
  SyncInterruptedError,
} from '~/features/relationships/services/runFollowing'
import {
  createFollowingScan,
  parseFollowingPage,
  readFollowingTotal,
} from '~/features/relationships/utils/following'
import { observeFollowing } from '~/features/relationships/utils/followingBridge'
import { createContentScriptContext } from '../helpers/contentScript'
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

    await new Promise(resolve => setTimeout(resolve, 200))
    const next = String(++number)
    const data = page([], cursor, next)

    cursor = next

    return {
      viewer,
      pages: [data],
    }
  })

  try {
    await expect(
      runFollowing({ signal: AbortSignal.abort(), onProgress: vi.fn() }),
    ).rejects.toThrow()
    expect(tabs.create).not.toHaveBeenCalled()
    const failure = vi.fn()
    const pending = runFollowing({
      signal: controller.signal,
      onProgress: vi.fn(),
    }).catch(failure)

    await vi.advanceTimersByTimeAsync(29_000)
    expect(failure).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    expect(failure).toHaveBeenCalledWith(new SyncInterruptedError('timeout'))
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

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.useRealTimers()
})

test('drains queued pages in order, validates the end and respects tab retention', async () => {
  const viewer = { viewerId: '1', handle: 'owner' }
  const progress = vi.fn()

  tabs.create.mockResolvedValue({ id: 7 })
  tabs.get.mockResolvedValue({})
  tabs.sendMessage.mockImplementation(async (_, { path }) =>
    path === '/owner/following'
      ? { viewer, pages: [page(['2'], undefined, 'a'), page(['2', '3'], 'a')] }
      : { viewer, total: 2 },
  )
  const policy = {
    ...DEFAULT_SYNC_PREFERENCES,
    autoClose: false,
    intervalMs: 400,
    screens: 1.5,
  }
  const result = await runFollowing({
    signal: new AbortController().signal,
    onProgress: progress,
    preferences: policy,
  })

  expect(result.members.map(item => item.id)).toEqual(['2', '3'])
  expect(progress.mock.calls).toEqual([
    [0, 2],
    [2, 2],
  ])
  expect(tabs.sendMessage).toHaveBeenLastCalledWith(7, {
    path: '/owner/following',
    type: 'read-following',
    scroll: { intervalMs: 400, screens: 1.5, adaptive: true, background: true },
  })
  expect(tabs.remove).not.toHaveBeenCalled()
  tabs.sendMessage.mockImplementation(async (_, { path }) =>
    path === '/owner/following'
      ? { viewer, pages: [page(['2', '3']), page(['2'])] }
      : { viewer, total: 2 },
  )
  await expect(
    runFollowing({
      signal: new AbortController().signal,
      onProgress: vi.fn(),
      preferences: policy,
    }),
  ).rejects.toThrow('Invalid following continuation')
})

test('uses the configured navigation deadline and leaves unrelated tabs open', async () => {
  vi.useFakeTimers()
  tabs.create.mockResolvedValue({ id: 9 })
  tabs.get.mockResolvedValue({})
  tabs.sendMessage.mockResolvedValue(null)
  const failure = vi.fn()
  const task = runFollowing({
    signal: new AbortController().signal,
    onProgress: vi.fn(),
    preferences: {
      ...DEFAULT_SYNC_PREFERENCES,
      loadSeconds: 5,
    },
  }).catch(failure)

  await vi.advanceTimersByTimeAsync(4800)
  expect(failure).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(400)
  await task
  expect(failure).toHaveBeenCalledWith(new SyncInterruptedError('timeout'))
  expect(tabs.remove).not.toHaveBeenCalled()
})

test('rejects invalid scroll settings before opening a sync tab', async () => {
  for (const invalid of [
    { intervalMs: 0 },
    { screens: 6 },
    { loadSeconds: 1 },
    { idleSeconds: 121 },
  ]) {
    await expect(
      runFollowing({
        signal: new AbortController().signal,
        onProgress: vi.fn(),
        preferences: {
          ...DEFAULT_SYNC_PREFERENCES,
          ...invalid,
        },
      }),
    ).rejects.toThrow()
  }

  expect(tabs.create).not.toHaveBeenCalled()
})

test('adaptive reads respect the background setting and wait at the loaded edge', async () => {
  vi.useFakeTimers()
  const scrollBy = vi.fn()
  const path = '/owner/following'
  const viewer = () => ({
    viewerId: '1',
    handle: 'owner',
  })
  const doc = { hidden: false, documentElement: { scrollHeight: 5000 } }

  vi.stubGlobal(
    'location',
    new URL('https://x.com/owner/following#xtk-following'),
  )
  vi.stubGlobal('window', { scrollBy, scrollY: 0 })
  vi.stubGlobal('innerHeight', 800)
  vi.stubGlobal('document', doc)
  const { ctx, sendMessage, invalidate } = createContentScriptContext()
  const bridge = observeFollowing(ctx)!
  const read = () => bridge.read(path, viewer, DEFAULT_SYNC_PREFERENCES)
  const publish = (evidence: unknown) =>
    sendMessage({
      channel: MEDIA_CAPTURE_CHANNEL,
      type: 'following-sync',
      evidence,
    })
  const initial = read()
  const first = page(['2'], undefined, 'a')
  const next = page(['3'], 'a', 'b')

  publish(first)
  publish(next)
  expect(await initial).toMatchObject({ pages: [first, next] })
  expect(scrollBy).not.toHaveBeenCalled()
  const pending = read()

  expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 1600)
  await vi.advanceTimersByTimeAsync(200)
  expect(await pending).toMatchObject({ pages: [] })
  doc.hidden = true
  await bridge.read(path, viewer, {
    ...DEFAULT_SYNC_PREFERENCES,
    background: false,
  })
  expect(scrollBy).toHaveBeenCalledOnce()
  expect(await read()).toMatchObject({ deferToSettings: true, pages: [] })
  expect(scrollBy).toHaveBeenCalledTimes(2)
  doc.hidden = false
  doc.documentElement.scrollHeight = 800
  const bottom = read()

  publish(page(['4'], 'b'))
  await bottom
  const fixed = bridge.read(path, viewer, {
    ...DEFAULT_SYNC_PREFERENCES,
    adaptive: false,
    intervalMs: 500,
    screens: 0.5,
  })

  expect(scrollBy).toHaveBeenLastCalledWith(0, 400)
  publish(page(['5']))
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(500)
  await fixed
  const last = read()

  invalidate()
  expect(await last).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

test.each([true, false])(
  'opens the sync tab with background=%s and never activates it during pagination',
  async background => {
    const viewer = { viewerId: '1', handle: 'owner' }
    const stage = vi.fn()
    const policy = { ...DEFAULT_SYNC_PREFERENCES, background }

    tabs.create.mockResolvedValue({ id: 11 })
    tabs.get.mockResolvedValue({})
    tabs.sendMessage.mockImplementation(async (_, { path, type }) => {
      if (type === 'check-following') {
        return true
      }

      return path === '/owner/following'
        ? { viewer, pages: [page(['2'])] }
        : { viewer, total: 1 }
    })
    await runFollowing({
      signal: new AbortController().signal,
      onProgress: vi.fn(),
      preferences: policy,
      onStage: stage,
    })
    expect(tabs.create).toHaveBeenCalledWith({
      url: 'https://x.com/home#xtk-following',
      active: !background,
    })
    expect(tabs.update.mock.calls.map(([, change]) => change)).toEqual([
      { url: 'https://x.com/owner#xtk-following' },
      { url: 'https://x.com/owner/following#xtk-following' },
    ])
    expect(stage).toHaveBeenLastCalledWith(
      expect.objectContaining({ tabId: 11, path: '/owner/following' }),
    )
  },
)

test('paces hidden list reads in Settings and resets the stall warning only on progress', async () => {
  vi.useFakeTimers()
  const viewer = { viewerId: '1', handle: 'owner' }
  const stage = vi.fn()
  const started = Date.now()
  const pages = [
    page(['2'], undefined, 'a'),
    page(['2'], 'a', 'b'),
    page(['3'], 'b'),
  ]
  let polls = 0

  tabs.create.mockResolvedValue({ id: 12 })
  tabs.get.mockResolvedValue({})
  tabs.sendMessage.mockImplementation(async (_, { path, type }) => {
    if (type === 'check-following') {
      return true
    }

    if (path !== '/owner/following') {
      return {
        viewer,
        total: 2,
      }
    }

    polls++

    return {
      viewer,
      pages: [pages.shift()],
      deferToSettings: true,
    }
  })
  const task = runFollowing({
    signal: new AbortController().signal,
    onProgress: vi.fn(),
    preferences: { ...DEFAULT_SYNC_PREFERENCES, adaptive: false },
    onStage: stage,
  })

  await vi.advanceTimersByTimeAsync(399)
  expect(polls).toBe(2)
  expect(stage.mock.calls.at(-1)?.[0].warnAt).toBe(started + 10000)
  await vi.advanceTimersByTimeAsync(1)
  await task
  expect(polls).toBe(3)
  expect(stage.mock.calls.at(-1)?.[0].warnAt).toBe(started + 10400)
})

test('keeps existing scroll choices when enabling background sync for legacy settings', () => {
  const stored = {
    adaptive: false,
    autoClose: false,
    intervalMs: 600,
    screens: 3,
    loadSeconds: 25,
    idleSeconds: 45,
  }

  expect(v.parse(SyncPreferencesSchema, stored)).toEqual({
    ...stored,
    background: true,
  })
  expect(v.is(SyncPreferencesSchema, { ...stored, background: 'true' })).toBe(
    false,
  )
})
