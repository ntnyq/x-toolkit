import { openDB } from 'idb'
import { expect, test, vi } from 'vitest'
import { getCircleRange } from '~/features/interaction-circle'
import { aggregateInteractions } from '~/features/interaction-circle/utils/aggregate'
import { createCircleQueryScheduler } from '~/features/interaction-circle/utils/queryScheduler'
import {
  clearCircleAccount,
  readAvatarTabs,
  readCircle,
  readCircleAccounts,
  recoverCircleRuns,
  removeAvatarTab,
  saveAvatarTab,
  saveCircle,
} from '~/features/interaction-circle/utils/repository'
import 'fake-indexeddb/auto'
import type { CircleSourceRun } from '~/features/interaction-circle/utils/repository'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'

const now = Date.now()
const range = { startMs: now - 100, endMs: now + 100 }
const run: CircleSourceRun = {
  ownerId: '1',
  runId: 'r',
  source: 'mentions',
  status: 'running',
  range,
  updatedAtMs: now,
  pages: 1,
  posts: 1,
  excluded: 0,
  url: 'https://x.com/notifications/mentions',
}
const event: CircleCapturePage['events'][number] = {
  actionPostId: '11',
  direction: 'incoming',
  peerId: '2',
  kind: 'mention',
  occurredAtMs: now,
}
const page: CircleCapturePage = {
  posts: [{ id: '11', time: now }],
  events: [event],
  profiles: [{ userId: '2', handle: 'peer' }],
  terminal: false,
  advanced: false,
  excluded: 0,
}

test('deduplicates across batches, upgrades kinds, recovers progress and clears only one account', async () => {
  await saveCircle(run, page)
  const other = { ...run, source: 'notifications' as const }

  await saveCircle(other, {
    ...page,
    events: [{ ...event, kind: 'reply' }],
    profiles: [{ userId: '2' }],
  })
  await saveCircle(run, page)
  await saveCircle({ ...run, ownerId: '3' }, page)
  expect(await recoverCircleRuns()).toHaveLength(3)
  const db = await openDB('x-toolkit-circle')

  expect(
    await db.getFromIndex('ranking', 'identity', ['1', '2', '11']),
  ).toMatchObject({
    sources: ['mentions', 'notifications'],
    kind: 'reply',
  })
  const result = await readCircle({ ownerId: '1', range })

  expect(result.ranking[0]).toMatchObject({
    total: 1,
    reply: 1,
    profile: { handle: 'peer' },
  })
  expect(result.runs[0]?.status).toBe('interrupted')
  await clearCircleAccount('1')
  expect((await readCircle({ ownerId: '1', range })).participants).toBe(0)
  expect((await readCircle({ ownerId: '3', range })).participants).toBe(1)
  vi.spyOn(Date, 'now').mockReturnValue(now + 91 * 86400000)
  await recoverCircleRuns()
  expect(await db.count('profiles')).toBe(0)
  expect(await db.count('ranking')).toBe(0)
  db.close()
})

test('expires avatar checkpoints and isolates reused tab IDs and owners', async () => {
  const previous = {
    tabId: 7,
    url: `https://x.com/old#xtk-circle-profile/${crypto.randomUUID()}`,
  }
  const current = {
    tabId: 7,
    url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
  }

  await saveAvatarTab('1', current)
  await saveAvatarTab('2', current)
  const db = await openDB('x-toolkit-circle')

  try {
    expect(db.version).toBe(3)
    await saveAvatarTab('1', previous)
    await db.add(
      'avatarTabs',
      { ...previous, createdAtMs: now - 91 * 86400000 },
      ['3', previous.tabId, previous.url],
    )
    const recovered = await recoverCircleRuns()

    expect(recovered).toHaveLength(3)
    expect(recovered).toContainEqual({ ...previous, avatarOwnerId: '1' })
    expect(await db.count('avatarTabs')).toBe(3)
    expect(await readAvatarTabs('1')).toHaveLength(2)
    expect(await recoverCircleRuns()).toEqual(expect.arrayContaining(recovered))

    await removeAvatarTab('1', previous.tabId, previous.url)
    expect(await readAvatarTabs('1')).toMatchObject([current])
    await clearCircleAccount('1')
    expect(await recoverCircleRuns()).toEqual([
      { ...current, avatarOwnerId: '2' },
    ])
  } finally {
    db.close()
    await clearCircleAccount('1')
    await clearCircleAccount('2')
    await clearCircleAccount('3')
  }
})

test('uses inclusive local days and rejects invalid calendar dates', () => {
  const today = new Date(2026, 0, 1, 13)

  expect(getCircleRange(7, today)).toEqual({
    startMs: +new Date(2025, 11, 26),
    endMs: +new Date(2026, 0, 2),
  })
  expect(getCircleRange({ start: '2024-02-29', end: '2024-02-29' })).toEqual(
    getCircleRange(1, new Date(2024, 1, 29)),
  )
  expect(() =>
    getCircleRange({ start: '2026-02-29', end: '2026-03-01' }),
  ).toThrow()
})

test('filters before grouping and ranks by total, last action and lexical peer ID', () => {
  const rows = Array.from({ length: 55 }, (_, i) => ({
    ...event,
    ownerId: '1',
    sources: [],
    peerId: String(i + 2),
    actionPostId: String(i + 100),
  }))
  const first = rows[0]!
  const events = [
    ...rows,
    {
      ...first,
      direction: 'outgoing' as const,
      kind: 'quote' as const,
      occurredAtMs: range.startMs,
    },
    { ...first, occurredAtMs: range.endMs },
    { ...first, ownerId: '3' },
  ]
  const query = { ownerId: '1', range, limit: 50 as const }
  const result = aggregateInteractions(events, query)

  expect(result).toMatchObject({
    participants: 55,
    mutual: 1,
    totals: { total: 56, incoming: 55, outgoing: 1 },
  })
  expect(result.ranking).toHaveLength(50)
  const picture = aggregateInteractions(events, {
    ...query,
    excludedIds: ['2'],
  })

  expect(picture.ranking).toHaveLength(50)
  expect(picture.ranking[0]?.peerId).toBe('10')
  expect(picture.totals).toEqual(result.totals)
  expect(picture.participants).toBe(result.participants)
  expect(result.ranking.slice(0, 2).map(p => p.peerId)).toEqual(['2', '10'])
  expect(
    aggregateInteractions(events, {
      ...query,
      direction: 'outgoing',
      kinds: ['quote'],
    }).totals.total,
  ).toBe(1)
})

test('coalesces duplicate page keys and preserves newer profile data', async () => {
  const scan = { ...run, ownerId: '82' }
  const avatarUrl = 'https://pbs.twimg.com/profile_images/2/a.jpg'

  await saveCircle(scan, {
    ...page,
    events: [event, { ...event, kind: 'reply' }, event],
    profiles: [...page.profiles, { userId: '2', avatarUrl }],
  })
  await saveCircle(
    { ...scan, updatedAtMs: now - 1 },
    { ...page, profiles: [{ userId: '2', handle: 'older' }] },
  )
  const result = await readCircle(scan)

  expect(result.ranking).toMatchObject([
    { reply: 1, total: 1, profile: { handle: 'peer', avatarUrl } },
  ])
  await clearCircleAccount(scan.ownerId)
})

test('selects the newest source and handle independently of primary key order', async () => {
  const ownerId = '999'

  await saveCircle({ ...run, ownerId, runId: 'a', ownerHandle: 'latest' })
  await saveCircle({
    ...run,
    ownerId,
    runId: 'z',
    ownerHandle: 'older',
    updatedAtMs: now - 1,
  })
  expect(
    (await readCircle({ ownerId, range })).runs.map(item => item.runId),
  ).toEqual(['a'])
  expect((await readCircleAccounts()).get(ownerId)).toBe('latest')
  await clearCircleAccount(ownerId)
})

test('reads a timestamp spanning multiple pages without crossing account or time boundaries', async () => {
  const ownerId = '777'

  await readCircle({ ownerId, range })
  await saveCircle(
    { ...run, ownerId },
    {
      ...page,
      events: Array.from({ length: 2060 }, (_, i) => ({
        ...event,
        actionPostId: String(i + 1),
        occurredAtMs: i < 2058 ? now : now + 1,
      })),
    },
  )
  const ranking = await readCircle({
    ownerId,
    range: { startMs: now, endMs: now + 1 },
  })

  expect(ranking.totals.total).toBe(2058)
  expect(ranking.participants).toBe(1)
  await clearCircleAccount(ownerId)
})

test.each([50, 100, 200, 500, 1000] as const)(
  'bounded ranking matches the full ordering with exclusions and ties (limit %i)',
  limit => {
    const events = Array.from({ length: 4500 }, (_, i) => ({
      ...event,
      ownerId: '1',
      sources: [],
      peerId: String(((i * 7919) % 1753) + 2),
      occurredAtMs: now - (i % 7),
      direction: i % 2 ? ('incoming' as const) : ('outgoing' as const),
    }))
    const excludedIds = ['2', '3', '4']
    const result = aggregateInteractions(events, {
      ownerId: '1',
      range,
      limit,
      excludedIds,
    })
    const peers = new Map<
      string,
      { peerId: string; total: number; lastMs: number }
    >()

    for (const row of events) {
      const peer = peers.get(row.peerId) ?? {
        peerId: row.peerId,
        total: 0,
        lastMs: 0,
      }

      peer.total++
      peer.lastMs = Math.max(peer.lastMs, row.occurredAtMs)
      peers.set(row.peerId, peer)
    }

    const ordered = [...peers.values()]
      .filter(peer => !excludedIds.includes(peer.peerId))
      .sort(
        (a, b) =>
          b.total - a.total
          || b.lastMs - a.lastMs
          || (a.peerId < b.peerId ? -1 : 1),
      )

    expect(result.ranking.map(peer => peer.peerId)).toEqual(
      ordered.slice(0, limit).map(peer => peer.peerId),
    )
    expect(result.mutual).toBe(peers.size)
  },
)

test('seeks the latest nonempty handle per owner and tracks deletes', async () => {
  const ownerId = '12345'

  for (const [runId, ownerHandle] of [
    ['a', 'older'],
    ['b', 'newer'],
    ['c', ''],
  ] as const) {
    await saveCircle({ ...run, ownerId, runId, ownerHandle })
  }

  await saveCircle({ ...run, ownerId, runId: 'd', updatedAtMs: now + 1 })
  expect((await readCircleAccounts()).get(ownerId)).toBe('newer')
  await clearCircleAccount(ownerId)
  expect((await readCircleAccounts()).has(ownerId)).toBe(false)
})

test('aborts between pages and keeps a later profile batch ordered', async () => {
  const ownerId = '2468'

  await readCircle({ ownerId, range })
  const events = Array.from({ length: 2100 }, (_, i) => ({
    ...event,
    peerId: String(3000 + i),
    actionPostId: String(i),
  }))

  await saveCircle(
    { ...run, ownerId },
    {
      ...page,
      events,
      profiles: events.map(({ peerId }) => ({
        userId: peerId,
        handle: `peer${peerId}`,
      })),
    },
  )
  const controller = new AbortController()
  const original = IDBObjectStore.prototype.getAllKeys
  const get = vi
    .spyOn(IDBObjectStore.prototype, 'getAllKeys')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = original.apply(this, args)

      if (this.name === 'ranking') {
        controller.abort()
      }

      return request
    })

  try {
    await expect(
      readCircle({ ownerId, range }, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(get).toHaveBeenCalledTimes(1)
  } finally {
    get.mockRestore()
  }

  const result = await readCircle({ ownerId, range, limit: 1000 })

  expect(result.ranking).toHaveLength(1000)
  expect(
    result.ranking.every(
      (peer, index) => peer.profile?.handle === `peer${3000 + index}`,
    ),
  ).toBe(true)
  await clearCircleAccount(ownerId)
})

test('skips empty kinds but retains owner and source metadata and treats omitted kinds as all', async () => {
  const ownerId = '98765'

  await saveCircle(
    { ...run, ownerId },
    { ...page, profiles: [{ userId: ownerId, handle: 'owner' }] },
  )
  const spy = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')

  try {
    const empty = await readCircle({ ownerId, range, kinds: [] })

    expect(empty).toMatchObject({
      ranking: [],
      participants: 0,
      mutual: 0,
      totals: { total: 0 },
      owner: { handle: 'owner' },
      runs: [{ runId: 'r' }],
    })
    expect(spy).not.toHaveBeenCalled()
    expect((await readCircle({ ownerId, range })).participants).toBe(1)
  } finally {
    spy.mockRestore()
    await clearCircleAccount(ownerId)
  }
})

test('shares the event scan across limits and exclusions and preserves independent ordered profiles', async () => {
  const ownerId = '123456'
  const events = Array.from({ length: 130 }, (_, i) => ({
    ...event,
    actionPostId: String(i + 20),
    peerId: String(i + 200),
  }))

  await saveCircle(
    { ...run, ownerId },
    {
      ...page,
      events,
      profiles: events.map(row => ({
        userId: row.peerId,
        handle: `p${row.peerId}`,
      })),
    },
  )
  const queue = createCircleQueryScheduler()
  const spy = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')

  try {
    const base = {
      ownerId,
      range,
      kinds: ['mention', 'mention'] as 'mention'[],
      direction: 'incoming' as const,
    }
    const [small, large] = await Promise.all([
      queue.request({ ...base, limit: 50, excludedIds: ['200'] }, 'a'),
      queue.request({ ...base, limit: 100, excludedIds: ['201', '202'] }, 'b'),
    ])

    expect(spy).toHaveBeenCalledTimes(1)
    expect(small?.ranking).toHaveLength(50)
    expect(small?.ranking[0]?.profile?.handle).toBe('p201')
    expect(large?.ranking).toHaveLength(100)
    expect(large?.ranking.slice(0, 2).map(peer => peer.peerId)).toEqual([
      '200',
      '203',
    ])
    expect(large?.participants).toBe(130)
    expect(large?.totals).toEqual(small?.totals)
  } finally {
    spy.mockRestore()
    await clearCircleAccount(ownerId)
  }
})

test('updates the covering key atomically on kind, direction and time correction and expiry', async () => {
  const ownerId = '56789'
  const scan = { ...run, ownerId }

  await saveCircle(scan, page)
  await saveCircle(scan, {
    ...page,
    events: [
      { ...event, kind: 'reply', direction: 'outgoing', occurredAtMs: now + 1 },
    ],
  })
  const result = await readCircle({ ownerId, range })

  expect(result.totals).toMatchObject({
    total: 1,
    reply: 1,
    outgoing: 1,
    mention: 0,
  })
  expect(
    (await readCircle({ ownerId, range, kinds: ['mention'] })).participants,
  ).toBe(0)
  const db = await openDB('x-toolkit-circle')
  const keys = IDBKeyRange.bound(`${ownerId}:`, `${ownerId};`)

  expect(await db.count('ranking', keys)).toBe(1)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 91 * 86400000)

  try {
    await recoverCircleRuns()
    expect(await db.count('ranking', keys)).toBe(0)
    expect(
      await db.count('runs', IDBKeyRange.bound([ownerId], [ownerId, []])),
    ).toBe(0)
  } finally {
    clock.mockRestore()
    db.close()
  }
})

test('preserves all kind and direction counters on expansion and timestamps outside compact integer range', () => {
  const kinds = ['mention', 'quote', 'reply', 'repost'] as const
  const events = kinds.flatMap((kind, i) =>
    (['incoming', 'outgoing'] as const).map((direction, j) => ({
      ...event,
      ownerId: '1',
      sources: [],
      kind,
      direction,
      peerId: String(2 + i * 2 + j),
      occurredAtMs: now + i,
    })),
  )
  const result = aggregateInteractions(
    [
      ...events,
      ...events.map(row => ({
        ...row,
        direction: 'outgoing' as const,
        occurredAtMs: now - 1,
      })),
    ],
    { ownerId: '1', range, excludedIds: ['2'] },
  )

  expect(result.mutual).toBe(4)
  expect(result.totals).toEqual({
    incoming: 4,
    outgoing: 12,
    reply: 4,
    quote: 4,
    mention: 4,
    repost: 4,
    total: 16,
  })

  for (const peer of result.ranking) {
    const row = events[Number(peer.peerId) - 2]!

    expect(peer).toMatchObject({
      [row.kind]: 2,
      lastMs: row.occurredAtMs,
      incoming: Number(row.direction === 'incoming'),
    })
  }

  const endMs = 8640000000000000
  const large = aggregateInteractions(
    [{ ...events[0]!, occurredAtMs: endMs - 1 }],
    { ownerId: '1', range: { startMs: 1, endMs } },
  )

  expect(large.ranking[0]).toMatchObject({
    lastMs: endMs - 1,
    incoming: 1,
    mention: 1,
  })
})

test('aborted writes roll back the ranking projection and its source checkpoint', async () => {
  const ownerId = '968483'
  const put = IDBObjectStore.prototype.put
  const spy = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'runs') {
        throw new Error('write failed')
      }

      return put.apply(this, args)
    })

  try {
    await expect(saveCircle({ ...run, ownerId }, page)).rejects.toThrow(
      'write failed',
    )
  } finally {
    spy.mockRestore()
  }

  expect(await readCircle({ ownerId, range })).toMatchObject({
    runs: [],
    participants: 0,
  })
})

test('skips unchanged records while committing progress, provenance and profile freshness', async () => {
  const ownerId = '876543'
  const scan = { ...run, ownerId }

  await saveCircle(scan, page)
  const db = await openDB('x-toolkit-circle')
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put')

  try {
    await saveCircle({ ...scan, pages: 2 }, page)
    expect(
      spy.mock.contexts.map(store => (store as IDBObjectStore).name),
    ).toEqual(['runs'])
    expect((await readCircle({ ownerId, range })).runs[0]?.pages).toBe(2)
    await saveCircle({ ...scan, source: 'posts', updatedAtMs: now + 2 }, page)
    await saveCircle(
      { ...scan, updatedAtMs: now + 1 },
      { ...page, profiles: [{ userId: '2', handle: 'older' }] },
    )
    expect(
      await db.getFromIndex('ranking', 'identity', [ownerId, '2', '11']),
    ).toMatchObject({ sources: ['mentions', 'posts'] })
    expect(await db.get('profiles', [ownerId, '2'])).toMatchObject({
      handle: 'peer',
      updatedAtMs: now + 2,
    })
  } finally {
    spy.mockRestore()
    db.close()
    await clearCircleAccount(ownerId)
  }
})

test('rolls back the entire page on an asynchronous unique index failure', async () => {
  const ownerId = '969584'
  const put = IDBObjectStore.prototype.put
  const spy = vi
    .spyOn(IDBObjectStore.prototype, 'put')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = put.apply(this, args)

      if (this.name === 'ranking') {
        this.add(args[0], 'duplicate')
      }

      return request
    })

  try {
    await expect(saveCircle({ ...run, ownerId }, page)).rejects.toThrow()
  } finally {
    spy.mockRestore()
  }

  const db = await openDB('x-toolkit-circle')

  try {
    expect(await db.get('profiles', [ownerId, '2'])).toBeUndefined()
    expect(await readCircle({ ownerId, range })).toMatchObject({
      runs: [],
      participants: 0,
    })
  } finally {
    db.close()
  }
})

test('preserves ties and half-open bounds across interleaved directions and split pages', async () => {
  const ownerId = '913501'
  const events = (['incoming', 'outgoing'] as const).flatMap((direction, d) =>
    [10, 10, 10, 9, 5, 5, 5, 5, 4, 1, 0, 0, 0].map((offset, i) => ({
      ...event,
      direction,
      actionPostId: String(100 * d + i + 1),
      peerId: String(2 + (i % 5)),
      occurredAtMs: now + offset,
      ownerId,
      sources: [run.source],
    })),
  )

  await saveCircle({ ...run, ownerId }, { ...page, events })
  const original = IDBObjectStore.prototype.getAllKeys
  const transactions = new Set<IDBTransaction>()
  let pending = 0
  let peak = 0
  const spy = vi
    .spyOn(IDBObjectStore.prototype, 'getAllKeys')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = original.apply(this, args)

      transactions.add(this.transaction)
      peak = Math.max(peak, ++pending)
      request.addEventListener('success', () => {
        pending--
      })

      return request
    })

  try {
    for (const direction of [undefined, 'incoming', 'outgoing'] as const) {
      for (const [start, end] of [
        [0, 11],
        [0, 10],
        [5, 6],
        [4, 5],
        [0, 1],
      ] as const) {
        peak = 0
        transactions.clear()
        const query = {
          ownerId,
          range: { startMs: now + start, endMs: now + end },
          direction,
        }
        const result = await readCircle(query, undefined, undefined, {
          batchSize: 2,
        })

        expect(result).toMatchObject(aggregateInteractions(events, query))
        expect(transactions.size).toBe(1)
        expect(pending).toBe(0)
        expect(peak).toBe(direction && end - start === 1 ? 1 : 2)
      }
    }
  } finally {
    spy.mockRestore()
    await clearCircleAccount(ownerId)
  }
})

test('stops both halves on cancellation and allows a fresh snapshot', async () => {
  const ownerId = '913502'
  const events = Array.from({ length: 100 }, (_, i) => ({
    ...event,
    actionPostId: String(i + 1),
    occurredAtMs: now - i,
  }))

  await saveCircle({ ...run, ownerId }, { ...page, events })
  const controller = new AbortController()
  const original = IDBObjectStore.prototype.getAllKeys
  let requests = 0
  const spy = vi
    .spyOn(IDBObjectStore.prototype, 'getAllKeys')
    .mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = original.apply(this, args)

      if (++requests === 3) {
        controller.abort()
      }

      return request
    })
  const query = {
    ownerId,
    range,
    direction: 'incoming' as const,
    kinds: ['mention' as const],
  }

  try {
    await expect(
      readCircle(query, controller.signal, undefined, { batchSize: 2 }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(requests).toBe(3)
  } finally {
    spy.mockRestore()
  }

  expect((await readCircle(query)).totals.total).toBe(events.length)
  await clearCircleAccount(ownerId)
})

test('hydrates only the winning prefix and reuses it for exclusions outside the ranking', async () => {
  const ownerId = '45701'
  const events = Array.from({ length: 120 }, (_, i) => ({
    ...event,
    actionPostId: String(i + 1),
    peerId: String(i + 500),
  }))

  await saveCircle(
    { ...run, ownerId },
    {
      ...page,
      events,
      profiles: events.map(({ peerId }) => ({
        userId: peerId,
        handle: `p${peerId}`,
      })),
    },
  )
  const queue = createCircleQueryScheduler(undefined, () => 0)
  const get = vi.spyOn(IDBObjectStore.prototype, 'get')
  const scan = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')
  const base = {
    ownerId,
    range,
    limit: 50 as const,
    direction: 'incoming' as const,
    kinds: ['mention' as const],
  }
  const distant = Array.from({ length: 997 }, (_, i) => String(1000 + i))

  try {
    const [one, two] = await Promise.all([
      queue.request(
        { ...base, excludedIds: ['500', '550', '550', ...distant] },
        'a',
      ),
      queue.request({ ...base, excludedIds: ['502', ...distant] }, 'b'),
    ])

    expect(one?.ranking.at(-1)?.profile?.handle).toBe('p551')
    expect(two?.ranking.at(-1)?.profile?.handle).toBe('p550')
    expect(get).toHaveBeenCalledTimes(53)
    const cached = await queue.request({ ...base, excludedIds: distant }, 'c')

    expect(cached?.ranking.at(-1)?.peerId).toBe('549')
    expect(scan).toHaveBeenCalledOnce()
    const extended = await queue.request(
      { ...base, excludedIds: ['500', '550', '551'] },
      'd',
    )

    expect(extended?.ranking.at(-1)?.peerId).toBe('552')
    expect(scan).toHaveBeenCalledTimes(2)
  } finally {
    queue.clearSnapshot()
    get.mockRestore()
    scan.mockRestore()
    await clearCircleAccount(ownerId)
  }
})

test('expires multiple key batches without removing a peer with a newer action', async () => {
  const ownerId = '45702'
  const db = await openDB('x-toolkit-circle')
  const events = Array.from({ length: 35 }, (_, i) => ({
    ...event,
    peerId: String(800 + i),
    actionPostId: String(900 + i),
    occurredAtMs: now - (now % 256) - 59,
  }))
  const recent = {
    ...event,
    peerId: '800',
    actionPostId: '1000',
    occurredAtMs: now + 86400000 * 2,
  }

  await saveCircle(
    { ...run, ownerId },
    {
      ...page,
      events: [...events, recent],
      profiles: events.map(({ peerId }) => ({
        userId: peerId,
        handle: `u${peerId}`,
      })),
    },
  )
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 91 * 86400000)

  try {
    await recoverCircleRuns()
    expect(
      await db.count(
        'ranking',
        IDBKeyRange.bound(`${ownerId}:`, `${ownerId};`),
      ),
    ).toBe(1)
    expect(
      await db.getAllKeys(
        'profiles',
        IDBKeyRange.bound([ownerId], [ownerId, []]),
      ),
    ).toEqual([[ownerId, '800']])
  } finally {
    clock.mockRestore()
    db.close()
    await clearCircleAccount(ownerId)
  }
})

for (const [limit, batchSize] of [
  [100, 64],
  [500, 96],
  [1000, 192],
] as const) {
  test(`aborts the first sparse profile batch for ${limit} peers and serves the next query`, async () => {
    const ownerId = '45703'
    const events = Array.from({ length: limit }, (_, i) => ({
      ...event,
      peerId: String(100000 + i * 10),
      actionPostId: String(i + 1),
    }))

    await saveCircle({ ...run, ownerId }, { ...page, events })
    const queue = createCircleQueryScheduler()
    const original = IDBObjectStore.prototype.get
    let requests = 0
    const spy = vi
      .spyOn(IDBObjectStore.prototype, 'get')
      .mockImplementation(function (this: IDBObjectStore, key) {
        const request = original.call(this, key)

        if (
          this.name === 'profiles'
          && Array.isArray(key)
          && key[1] !== ownerId
          && ++requests === 1
        ) {
          queueMicrotask(() => queue.cancel('closed'))
        }

        return request
      })

    try {
      const obsolete = queue.request({ ownerId, range, limit }, 'closed')
      const next = queue.request({ ownerId, range, kinds: [] }, 'next')

      expect(await obsolete).toBeUndefined()
      expect((await next)?.participants).toBe(0)
      expect(requests).toBe(batchSize)
      expect(
        (await queue.request({ ownerId, range, limit }, 'next'))?.ranking,
      ).toHaveLength(limit)
    } finally {
      spy.mockRestore()
      await clearCircleAccount(ownerId)
    }
  })
}

test('checks both changed date boundaries before reusing a filtered ranking with exclusions', async () => {
  const ownerId = '45704'
  const events = [-20, 0, 20].map((delta, i) => ({
    ...event,
    peerId: String(i + 90),
    actionPostId: String(i + 1),
    occurredAtMs: now + delta,
  }))

  await saveCircle({ ...run, ownerId }, { ...page, events })
  const queue = createCircleQueryScheduler(undefined, () => 0)
  const scan = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')
  const read = (start: number, end: number) =>
    queue.request(
      {
        ownerId,
        direction: 'incoming',
        kinds: ['mention'],
        excludedIds: ['91'],
        range: { startMs: now + start, endMs: now + end },
      },
      'reader',
    )

  try {
    expect((await read(-19, 20))?.ranking).toEqual([])
    expect((await read(-18, 19))?.participants).toBe(1)
    expect(scan).toHaveBeenCalledOnce()
    expect((await read(-20, 20))?.ranking.map(peer => peer.peerId)).toEqual([
      '90',
    ])
    expect((await read(-20, 21))?.ranking.map(peer => peer.peerId)).toEqual([
      '92',
      '90',
    ])
    expect((await read(-19, 20))?.participants).toBe(1)
    expect(scan).toHaveBeenCalledTimes(4)
  } finally {
    scan.mockRestore()
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test('preserves numeric ID spelling, lexical ties, ownership and exclusions across key pages', async () => {
  const ownerId = '999999999'
  const ids = [
    '9',
    '09',
    '009',
    '10',
    '0',
    '999999999',
    '1000000000',
    '1234567890123456789012345',
    '1234567890123456789012346',
  ]
  const events = ids.flatMap(peerId =>
    [0, 1].map(i => ({
      ...event,
      peerId,
      actionPostId: String(i + 1),
    })),
  )

  await saveCircle({ ...run, ownerId }, { ...page, events })

  try {
    const result = await readCircle(
      { ownerId, range, excludedIds: ['09'] },
      undefined,
      undefined,
      { batchSize: 3 },
    )

    expect(result.ranking.map(row => row.peerId)).toEqual(
      ids.filter(id => id !== ownerId && id !== '09').sort(),
    )
    expect(result.participants).toBe(ids.length - 1)
    expect(result.ranking.every(row => row.total === 2)).toBe(true)
  } finally {
    await clearCircleAccount(ownerId)
  }
})

test('retries a late subscriber when the leading profile was skipped during hydration', async () => {
  const ownerId = '49001'
  const base = { ownerId, range, limit: 50 as const }

  await saveCircle({ ...run, ownerId }, page)
  const queue = createCircleQueryScheduler(undefined, () => 0)
  const original = IDBObjectStore.prototype.get
  let late: ReturnType<typeof queue.request> | undefined
  const get = vi
    .spyOn(IDBObjectStore.prototype, 'get')
    .mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      late = queue.request(base, 'late')

      return original.apply(this, args)
    })

  try {
    expect(
      (await queue.request({ ...base, excludedIds: ['2'] }, 'first'))?.ranking,
    ).toEqual([])
    expect((await late)?.ranking[0]?.profile?.handle).toBe('peer')
    expect(get).toHaveBeenCalledTimes(3)
  } finally {
    get.mockRestore()
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})
