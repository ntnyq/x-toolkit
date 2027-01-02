import { expect, test, vi } from 'vitest'
import { aggregateInteractions } from '~/features/interaction-circle/utils/aggregate'
import {
  getCircleDatabase,
  getRankingKey,
} from '~/features/interaction-circle/utils/database'
import { createCircleQueryScheduler } from '~/features/interaction-circle/utils/queryScheduler'
import { createRankingTable } from '~/features/interaction-circle/utils/rankingTable'
import * as windowModule from '~/features/interaction-circle/utils/rankingWindow'
import { createRankingWindow } from '~/features/interaction-circle/utils/rankingWindow'
import * as repository from '~/features/interaction-circle/utils/repository'
import {
  clearCircleAccount,
  readCircle,
} from '~/features/interaction-circle/utils/repository'
import { RETENTION_MS } from '~/features/interaction-circle/utils/transactions'
import 'fake-indexeddb/auto'

test('checks only changed edges for 100 windows and rescans on inclusive starts and exclusive ends', async () => {
  const now = Date.now()
  const ownerId = '813809'
  const db = await getCircleDatabase()

  for (const [i, offset] of [-10, 0, 10, 10].entries()) {
    const row = {
      ownerId,
      peerId: String(i + 2),
      actionPostId: String(400 + i),
      occurredAtMs: now + offset,
      direction: i % 2 ? ('incoming' as const) : ('outgoing' as const),
      kind: i === 3 ? ('reply' as const) : ('mention' as const),
      sources: ['mentions' as const],
    }

    await db.put('ranking', row, getRankingKey(row))
  }

  const queue = createCircleQueryScheduler(undefined, () => 7)
  const scans = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')
  const probes = vi.spyOn(IDBObjectStore.prototype, 'getKey')
  const request = (start: number, end: number) =>
    queue.request(
      { ownerId, range: { startMs: now + start, endMs: now + end } },
      'test',
      7,
    )

  try {
    const original = await request(-5, 5)

    expect(original?.participants).toBe(1)
    scans.mockClear()

    for (let i = 0; i < 100; i++) {
      const result = await request(-9 + (i % 9), 1 + (i % 10))

      expect(result).toBe(original)
    }

    expect(scans).not.toHaveBeenCalled()
    expect(probes).toHaveBeenCalled()
    expect((await request(-10, 10))?.participants).toBe(2)
    expect((await request(-10, 11))?.participants).toBe(4)
    expect((await request(0, 11))?.participants).toBe(3)
    expect((await request(1, 11))?.participants).toBe(2)
    expect((await request(1, 10))?.participants).toBe(0)
    expect((await request(-12, -9))?.participants).toBe(1)
    expect(scans).toHaveBeenCalled()
  } finally {
    scans.mockRestore()
    probes.mockRestore()
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test('invalidates edge probes during a writer change or cancellation and never extends cache lifetime', async () => {
  const now = Date.now()
  const ownerId = '813810'
  let generation = 1
  const queue = createCircleQueryScheduler(undefined, () => generation)
  const request = (offset: number) =>
    queue.request(
      { ownerId, range: { startMs: now - 100, endMs: now + 100 + offset } },
      'page',
      generation,
    )
  const get = IDBObjectStore.prototype.getKey
  const probes = vi.spyOn(IDBObjectStore.prototype, 'getKey')
  const spy = vi.spyOn(Date, 'now').mockReturnValue(now)

  try {
    const first = await request(0)

    probes.mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      const result = get.apply(this, args)

      generation++

      return result
    })
    expect(await request(1)).not.toBe(first)
    const second = await request(2)

    probes.mockImplementationOnce(function (this: IDBObjectStore, ...args) {
      const result = get.apply(this, args)

      queueMicrotask(() => queue.cancel('page'))

      return result
    })
    expect(await request(3)).toBeUndefined()
    expect(await request(4)).toBe(second)
    spy.mockReturnValue(now + 4000)
    expect(await request(5)).toBe(second)
    spy.mockReturnValue(now + 5100)
    expect(await request(6)).not.toBe(second)
  } finally {
    spy.mockRestore()
    probes.mockRestore()
    queue.clearSnapshot()
  }
})

test('discards the entire projection after overflow and never retains a partial suffix', () => {
  const projection = createRankingWindow({ startMs: 1, endMs: 2 })

  expect(projection.capture('a', 65536)?.times.byteLength).toBe(524288)
  expect(projection.capture('b', 1)).toBeUndefined()
  expect(projection.capture('a', 1)).toBeUndefined()
  expect(projection.pages.size).toBe(0)
})

test('retains 9000 repeated participants in compact counters within the byte budget', () => {
  const range = { startMs: 1, endMs: 3 }
  const table = createRankingTable('0')
  const window = createRankingWindow(range)

  window.capture('a', 18000, 1, 2)

  for (let i = 1; i <= 9000; i++) {
    const slot = table.intern(`${i}:1`, 0)

    table.update(slot, 1, 'incoming', 'mention', 1)
    table.update(slot, 2, 'outgoing', 'reply', 1)
  }

  expect(window.remaining).toBeGreaterThan(0)
  window.publish(table, range)
  expect(window.remaining).toBeGreaterThan(0)
  expect(window.pages.size).toBe(1)
  expect(window.table).toBe(table)
  expect(table.compacted).toBe(false)
  expect(table.finish({ ownerId: '0', range }).mutual).toBe(9000)
})

test('recounts overlaps exactly across ties, expansions, shifts, different filters and invalidation', async () => {
  const now = Date.now() - 10000
  const ownerId = '813811'
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking', 'readwrite')
  const rows = Array.from({ length: 4200 }, (_, i) => ({
    ownerId,
    peerId: String(100 + (i % 671)),
    actionPostId: String(i + 1),
    occurredAtMs: now + Math.floor(i / 2),
    direction: i % 2 ? ('incoming' as const) : ('outgoing' as const),
    kind: i % 3 ? ('mention' as const) : ('quote' as const),
    sources: ['mentions' as const],
  }))

  await Promise.all(rows.map(row => tx.store.put(row, getRankingKey(row))))
  await tx.done
  let version = 0
  const queue = createCircleQueryScheduler(undefined, () => version)
  const query = (start: number, end: number) => ({
    ownerId,
    range: { startMs: now + start, endMs: now + end },
    limit: 50 as const,
    excludedIds: ['100', '101'],
  })
  const read = (start: number, end: number) =>
    queue.request(query(start, end), 'page', version)
  const spy = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')

  try {
    const projection = createRankingWindow(query(50, 2000).range)

    await readCircle(query(50, 2000), undefined, undefined, {
      window: projection,
    })
    expect(projection.table!.trim(8192)).toBe(true)
    expect(projection.table!.compacted).toBe(true)
    spy.mockClear()
    const replay = await readCircle(query(101, 1899), undefined, undefined, {
      window: projection,
    })

    expect(spy).not.toHaveBeenCalled()
    expect(replay).toEqual(await readCircle(query(101, 1899)))
    expect(
      await readCircle(query(0, 2100), undefined, undefined, {
        window: projection,
      }),
    ).toEqual(await readCircle(query(0, 2100)))
    const controller = new AbortController()
    const original = IDBObjectStore.prototype.getAllKeys

    spy.mockImplementationOnce(function (this: IDBObjectStore, range, count) {
      const pending = original.call(this, range, count)

      queueMicrotask(() => controller.abort())

      return pending
    })
    await expect(
      readCircle(query(-1, 2101), controller.signal, undefined, {
        window: projection,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(projection.table).toBeUndefined()
    expect(projection.pages.size).toBe(0)
    await read(50, 2000)
    await read(100, 1900)
    const expected = await readCircle(query(125, 1800))

    expect(expected).toMatchObject(
      aggregateInteractions(rows, query(125, 1800)),
    )

    spy.mockClear()
    expect(await read(125, 1800)).toEqual(expected)
    expect(spy).not.toHaveBeenCalled()

    for (const [start, end] of [
      [0, 2050],
      [0, 1899],
      [101, 2100],
      [101, 1899],
      [1900, 2000],
      [0, 100],
    ] as const) {
      const result = await read(start, end)

      expect(result).toEqual(await readCircle(query(start, end)))
      expect(result).toMatchObject(
        aggregateInteractions(rows, query(start, end)),
      )
    }

    const filtered = { ...query(25, 2000), direction: 'outgoing' as const }

    expect(await queue.request(filtered, 'page', version)).toEqual(
      await readCircle(filtered),
    )
    await read(0, 2000)
    await read(1, 1999)
    version++
    await db.delete('ranking', getRankingKey(rows[12]!))
    spy.mockClear()
    const result = await read(2, 1998)

    expect(spy).toHaveBeenCalled()
    expect(result).toEqual(await readCircle(query(2, 1998)))
  } finally {
    spy.mockRestore()
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test('shares 1000-person scans, reads each shifted edge once and expires profile hits and misses', async () => {
  const db = await getCircleDatabase()
  const ownerId = '888888'
  const start = Date.now() - 10000
  const tx = db.transaction(['ranking', 'profiles'], 'readwrite')

  for (let i = 0; i < 3100; i++) {
    const peerId = String(10000 + i)
    const row = {
      ownerId,
      peerId,
      actionPostId: String(i),
      occurredAtMs: start + i,
      kind: 'mention' as const,
      direction: 'incoming' as const,
      sources: ['mentions' as const],
    }

    await tx.objectStore('ranking').put(row, getRankingKey(row))

    if (i === 2999) {
      await tx
        .objectStore('profiles')
        .put({ ownerId, userId: peerId, handle: 'first', updatedAtMs: start })
    }
  }

  await tx.done
  const query = (end: number) => ({
    ownerId,
    limit: 1000 as const,
    range: { startMs: start, endMs: start + end },
  })
  const queue = createCircleQueryScheduler(undefined, () => 0)
  const scans = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')
  const gets = vi.spyOn(IDBObjectStore.prototype, 'get')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start + 10000)

  try {
    using _deadline = vi
      .spyOn(performance, 'now')
      .mockReturnValue(100)
      .mockReturnValueOnce(0)
    const results = await Promise.all(
      [3000, 2999, 2998, 2997].map(end =>
        queue.request(query(end), String(end)),
      ),
    )

    expect(results.map(result => result?.participants)).toEqual([
      3000, 2999, 2998, 2997,
    ])
    expect(results[0]?.ranking[0]?.profile?.handle).toBe('first')
    expect(gets).toHaveBeenCalledTimes(1)
    expect(
      Math.max(...scans.mock.calls.map(([, size]) => size ?? Infinity)),
    ).toBe(768)

    for (const [i, separate] of [
      { ...query(3000), ownerId: '11110000' },
      { ...query(3000), range: { startMs: start + 4000, endMs: start + 5000 } },
    ].entries()) {
      const release = Promise.withResolvers<void>()

      const started = Promise.withResolvers<void>()

      using pause = vi
        .spyOn(repository, 'readCircle')
        .mockImplementationOnce(async (...args) => {
          started.resolve()
          await release.promise

          return readCircle(...args)
        })
      const cold = queue.request(separate, 'cold')

      await started.promise

      try {
        const a = queue.request(query(2996 - i * 3), 'cached')
        const b = queue.request(query(2995 - i * 3), 'cached2')
        const cancelled = queue.request(query(2994 - i * 3), 'cancelled')

        queue.cancel('cancelled')
        expect(await cancelled).toBeUndefined()
        expect(pause).toHaveBeenCalledTimes(2)
        expect((await a)?.participants).toBe(2996 - i * 3)
        expect(pause).toHaveBeenCalledTimes(3)
        expect((await b)?.participants).toBe(2995 - i * 3)
        queue.cancel('cold')
      } finally {
        release.resolve()
        await cold
        pause.mockRestore()
      }
    }

    expect(
      scans.mock.results.reduce(
        (sum, request) => sum + request.value.result.length,
        0,
      ),
    ).toBe(3000)
    scans.mockClear()
    await queue.request(query(3020), 'a')
    await queue.request(query(3030), 'a')
    expect(
      scans.mock.results.reduce(
        (sum, request) => sum + request.value.result.length,
        0,
      ),
    ).toBe(30)
    scans.mockClear()
    const excludedIds = Array.from({ length: 1000 }, (_, i) =>
      String(13029 - i),
    )

    gets.mockClear()
    const filtered = await queue.request(
      { ...query(3030), limit: 50, excludedIds },
      'b',
    )

    expect(filtered?.ranking[0]?.peerId).toBe('12029')
    expect(gets).toHaveBeenCalledTimes(50)
    expect(scans).not.toHaveBeenCalled()
    await db.put('profiles', {
      ownerId,
      userId: '13029',
      handle: 'new',
      updatedAtMs: start + 9999,
    })
    clock.mockReturnValue(start + 15001)
    expect(
      (await queue.request(query(3030), 'c'))?.ranking[0]?.profile?.handle,
    ).toBe('new')
    expect(scans).toHaveBeenCalled()
    queue.clearSnapshot()
    const order: number[] = []
    const jobs = [3000, 0, 2999, 2998, 2997].map(end =>
      queue
        .request(
          end ? query(end) : { ...query(3000), ownerId: '22220000' },
          String(end),
        )
        .then(() => order.push(end)),
    )

    await Promise.all(jobs)
    expect(order).toEqual([3000, 2999, 2998, 0, 2997])
  } finally {
    clock.mockRestore()
    scans.mockRestore()
    gets.mockRestore()
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test('keeps all decimal widths distinct across hash growth, equal timestamps and moving exclusions', async () => {
  const ownerId = '777777'
  const db = await getCircleDatabase()
  const now = Date.now()
  const ids = Array.from({ length: 25 }, (_, i) => '1'.padStart(i + 1, '0'))

  ids.push('9007199254740992', '9007199254740993', '9999999999999999999999999')
  const tx = db.transaction('ranking', 'readwrite')

  for (let i = 0; i < 3300; i++) {
    const row = {
      ownerId,
      peerId: ids[i] ?? String(100000 + i),
      actionPostId: String(i),
      direction: 'incoming' as const,
      kind: 'reply' as const,
      occurredAtMs: now - Number(i >= ids.length),
      sources: ['posts' as const],
    }

    await tx.store.put(row, getRankingKey(row))
  }

  await tx.done
  const queue = createCircleQueryScheduler(undefined, () => 0)
  const query = {
    ownerId,
    range: { startMs: now - 2, endMs: now + 1 },
    limit: 1000 as const,
  }

  try {
    const first = await queue.request(query, 'one')

    expect(
      first?.ranking.slice(0, ids.length).map(peer => peer.peerId),
    ).toEqual(ids.toSorted())
    using reads = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')
    const next = await queue.request(
      {
        ...query,
        range: { ...query.range, startMs: now },
        excludedIds: ['01'],
      },
      'two',
    )

    expect(reads).not.toHaveBeenCalled()
    expect(next?.ranking.map(peer => peer.peerId)).toEqual(
      ids.filter(id => id !== '01').toSorted(),
    )
    expect(first?.participants).toBe(3300)
    expect(first?.totals.total).toBe(3300)
    expect(next?.participants).toBe(ids.length)
  } finally {
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test('suppresses repeated projection allocations after overflow until the version changes', async () => {
  const db = await getCircleDatabase()
  const ownerId = '555512'
  const start = Date.now() - 5000
  const tx = db.transaction('ranking', 'readwrite')

  for (let i = 0; i < 2100; i++) {
    const row = {
      ownerId,
      peerId: String(i + 1),
      actionPostId: String(i),
      direction: 'incoming' as const,
      kind: 'reply' as const,
      occurredAtMs: start + i,
      sources: ['posts' as const],
    }

    await tx.store.put(row, getRankingKey(row))
  }

  await tx.done
  let generation = 0
  const queue = createCircleQueryScheduler(undefined, () => generation)
  const request = () =>
    queue.request(
      { ownerId, range: { startMs: start, endMs: start + 2100 }, limit: 1000 },
      'page',
      generation,
    )
  const createWindow = createRankingWindow

  using windows = vi
    .spyOn(windowModule, 'createRankingWindow')
    .mockImplementationOnce(range => {
      const window = createWindow(range)

      window.capture('over', 65537)

      return window
    })

  try {
    for (let i = 0; i < 4; i++) {
      expect((await request())?.participants).toBe(2100)
    }

    expect(windows).toHaveBeenCalledOnce()
    generation++
    await request()
    expect(windows).toHaveBeenCalledTimes(2)
  } finally {
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test('hydrates adjacent long IDs and falls back when interleaved records truncate a range', async () => {
  const db = await getCircleDatabase()
  const ownerId = '666112'
  const start = Date.now() - 5000
  const tx = db.transaction(['ranking', 'profiles'], 'readwrite')

  for (let i = 0; i < 500; i++) {
    const peerId = `1234567890123${String(100000 + i)}`
    const row = {
      ownerId,
      peerId,
      actionPostId: String(i),
      direction: 'incoming' as const,
      kind: 'reply' as const,
      occurredAtMs: start + 500 - i,
      sources: ['posts' as const],
    }

    await tx.objectStore('ranking').put(row, getRankingKey(row))

    if (i !== 120) {
      await tx
        .objectStore('profiles')
        .put({ ownerId, userId: peerId, updatedAtMs: start })
    }

    if (i < 32) {
      await tx
        .objectStore('profiles')
        .put({ ownerId, userId: `${peerId}1`, updatedAtMs: start })
    }
  }

  await tx.done
  using ranges = vi.spyOn(IDBObjectStore.prototype, 'getAll')
  using points = vi.spyOn(IDBObjectStore.prototype, 'get')

  try {
    const result = await readCircle({
      ownerId,
      range: { startMs: start, endMs: start + 501 },
      limit: 500,
    })

    expect(result.ranking).toHaveLength(500)
    expect(
      result.ranking.every((peer, i) =>
        i === 120 ? !peer.profile : peer.peerId === peer.profile?.userId,
      ),
    ).toBe(true)
    expect(ranges).toHaveBeenCalled()
    expect(
      Math.max(
        ...ranges.mock.calls.map(([, size]) =>
          typeof size === 'number' ? size : Infinity,
        ),
      ),
    ).toBe(121)
    expect(points.mock.calls.length).toBeGreaterThan(1)
    expect(points.mock.calls.length).toBeLessThan(32)
  } finally {
    await clearCircleAccount(ownerId)
  }
})

test.each([52429, 52430, 65535, 65536])(
  'retains complete event columns for %i peers across index growth',
  size => {
    const range = { startMs: 1, endMs: size + 1 }
    const table = createRankingTable('0')
    const window = createRankingWindow(range)

    for (let i = 0; i < size; i += 1024) {
      const length = Math.min(1024, size - i)
      const page = window.capture('events', length, 1, size)!

      for (let j = 0; j < length; j++) {
        const id = i + j + 1
        const slot = table.intern(`123456789012345${id}:`, 0)

        page.ids[j] = slot
        page.times[j] = size - id
        table.update(slot, size - id + 1, 'incoming', 'reply', 1)
      }

      expect(page.ids[length - 1]).toBe(i + length)
    }

    window.publish(table, range)
    expect(window.table).toBe(table)
    expect(table.compacted).toBe(false)
    expect(table.finish({ ownerId: '0', range }).participants).toBe(size)
    expect(table.intern(`123456789012345${size}:`, 0)).toBe(size)
  },
)

test('keeps short singleton columns compact and widens distant dates without rounding', () => {
  const table = createRankingTable('0')

  for (let i = 1; i <= 40000; i++) {
    table.update(table.intern(`${i}:`, 0), i, 'outgoing', 'quote', 1)
  }

  expect(table.bytes).toBeLessThan(470000)
  table.update(table.intern('40001:', 0), 2 ** 40, 'incoming', 'reply', 1)
  const query = { ownerId: '0', range: { startMs: 1, endMs: 2 ** 41 } }

  expect(table.finish(query).ranking.slice(0, 2)).toMatchObject([
    { peerId: '40001', lastMs: 2 ** 40 },
    { peerId: '40000', lastMs: 40000 },
  ])
})

test('widens counters before the 65536th event for a single participant', () => {
  const table = createRankingTable('0')
  const slot = table.intern('123:', 0)

  for (let i = 1; i <= 65536; i++) {
    table.update(slot, i, 'incoming', 'reply', 1)
  }

  const query = { ownerId: '0', range: { startMs: 1, endMs: 65537 } }

  expect(table.finish(query).ranking[0]).toMatchObject({
    total: 65536,
    incoming: 65536,
    reply: 65536,
    lastMs: 65536,
  })
  table.update(slot, 1, 'incoming', 'reply', -1)
  expect(table.finish(query).ranking[0]).toMatchObject({
    total: 65535,
    reply: 65535,
  })
})

test('shares profile hits and misses across disjoint dates only until the original expiry', async () => {
  const ownerId = '818181'
  const start = Date.now() - 20000
  const db = await getCircleDatabase()
  const tx = db.transaction(['ranking', 'profiles'], 'readwrite')

  for (let i = 0; i < 4096; i++) {
    const row = {
      ownerId,
      peerId: String((i % 32) + 1),
      actionPostId: String(i),
      occurredAtMs: start + i,
      direction: 'incoming' as const,
      kind: 'mention' as const,
      sources: ['mentions' as const],
    }

    await tx.objectStore('ranking').put(row, getRankingKey(row))
  }

  await tx
    .objectStore('profiles')
    .put({ ownerId, userId: '32', updatedAtMs: start, handle: 'latest' })
  await tx.done
  const queue = createCircleQueryScheduler(undefined, () => 0)
  const run = (offset: number) =>
    queue.request(
      {
        ownerId,
        limit: 50,
        range: { startMs: start + offset, endMs: start + offset + 2048 },
      },
      'reader',
    )

  using clock = vi.spyOn(Date, 'now').mockReturnValue(start + 20000)
  using reads = vi.spyOn(IDBObjectStore.prototype, 'get')

  try {
    const first = await run(0)

    expect(first?.ranking[0]?.profile?.handle).toBe('latest')
    reads.mockClear()
    clock.mockReturnValue(start + 24000)
    expect((await run(2048))?.ranking[0]?.profile?.handle).toBe('latest')
    expect(reads).not.toHaveBeenCalled()
    reads.mockClear()
    clock.mockReturnValue(start + 25001)
    await run(0)
    expect(reads).toHaveBeenCalledTimes(33)
  } finally {
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test.each(['incoming', 'outgoing'] as const)(
  'keeps the 50th tie correct when a new %s edge overflows before removing the last mention',
  async direction => {
    const ownerId = '810031'
    const start = Date.now() - 1000
    const db = await getCircleDatabase()
    const tx = db.transaction('ranking', 'readwrite')

    for (let i = 0; i < 101; i++) {
      const row = {
        ownerId,
        peerId: i === 0 ? '9' : i <= 2 ? '2' : String(100 + (i % 49)),
        actionPostId: String(i + 1),
        direction,
        kind: i < 2 ? ('reply' as const) : ('mention' as const),
        occurredAtMs: start + (i < 2 ? 0 : i === 2 ? 2 : 1),
        sources: ['mentions' as const],
      }

      await tx.store.add(row, getRankingKey(row))
    }

    await tx.done

    try {
      const q = {
        ownerId,
        range: { startMs: start + 1, endMs: start + 3 },
        limit: 50 as const,
      }
      const window = createRankingWindow(q.range)

      await readCircle(q, undefined, undefined, { window })
      window.capture('padding', window.remaining, 1, 2)
      const shifted = { ...q, range: { startMs: start, endMs: start + 2 } }
      const next = await readCircle(shifted, undefined, undefined, { window })

      expect(next.ranking.at(-1)).toMatchObject({ peerId: '2', lastMs: start })
      expect(next).toEqual(await readCircle(shifted))
      expect(window.remaining).toBe(-1)
    } finally {
      await clearCircleAccount(ownerId)
    }
  },
)

test('retains tiny adjacent pages without losing timestamps or charging unused slots', () => {
  const range = { startMs: 1, endMs: 2 }
  const window = createRankingWindow(range)
  const table = createRankingTable('0')

  for (let i = 1; i <= 2048; i++) {
    const page = window.capture('a', 1, i, i)!

    page.ids[0] = i
    window.publish(table, { startMs: i, endMs: i + 1 })
  }

  const group = window.pages.get('a')!

  expect(window.remaining).toBe(65536 - 2048)
  expect(group).toHaveLength(16)

  for (const page of group) {
    expect([...page.times].map(t => t + page.base)).toEqual([...page.ids])
    expect(page.ids[0]).toBe(page.base + 127)
  }
})

test('uses complete prefetched edges and reselects after the reserve runs out', async () => {
  const ownerId = '811877'
  const start = Date.now() - 100000
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking', 'readwrite')

  for (let i = 0; i < 3200; i++) {
    const row = {
      ownerId,
      peerId: String(10000 + i),
      actionPostId: String(i + 1),
      direction: 'incoming' as const,
      kind: 'reply' as const,
      occurredAtMs: start + (i < 90 ? -2 : i < 100 ? -1 : (i - 100) * 10),
      sources: ['mentions' as const],
    }

    await tx.store.add(row, getRankingKey(row))
  }

  await tx.done
  const q = (shift: number, lower = 0) => ({
    ownerId,
    limit: 1000 as const,
    range: { startMs: start + lower, endMs: start + 31000 - shift * 10 },
  })
  const window = createRankingWindow(q(0).range)
  const read = (shift: number, lower = 0) =>
    readCircle(q(shift, lower), undefined, undefined, { window })

  try {
    using timer = vi.spyOn(performance, 'now').mockReturnValue(100)
    const slow = createRankingWindow(q(0).range)

    timer.mockReturnValueOnce(0)
    const slowResult = await readCircle(q(0), undefined, undefined, {
      window: slow,
    })

    expect(slow.replacements.size).toBe(40)
    expect(slow.range.startMs).toBe(start - 1)
    const queued = createRankingWindow(q(0).range)

    timer.mockReturnValueOnce(0)
    const shared = await readCircle(q(0), undefined, undefined, {
      window: queued,
      getPendingEdges: () => q(3).range,
    })

    expect(shared).toEqual(slowResult)
    expect(queued.replacements.size).toBe(3)
    expect(queued.range).toEqual(q(0).range)
    expect(queued.directoryBytes).toBeGreaterThan(0)
    const initial = await read(0)

    expect(slowResult).toEqual(initial)

    expect(initial.ranking).toHaveLength(1000)
    expect(window.range.startMs).toBe(start - 1)
    expect(window.profiles.size).toBe(1000)
    expect(window.replacements.size).toBe(80)
    using transactions = vi.spyOn(IDBDatabase.prototype, 'transaction')
    const second = await read(37, -1)
    const third = await read(74, -1)

    expect(transactions).not.toHaveBeenCalled()
    expect(second).toEqual(await readCircle(q(37, -1)))
    expect(third).toEqual(await readCircle(q(74, -1)))

    for (const shift of [81, 210, 500, 0, 45]) {
      expect(await read(shift, -2)).toEqual(await readCircle(q(shift, -2)))
    }

    expect(initial.ranking[0]?.lastMs).toBe(start + 30990)
  } finally {
    await clearCircleAccount(ownerId)
  }
})

test('revalidates a retained winner that reappears below the cutoff and grows the requested prefix', () => {
  const table = createRankingTable('0')
  const q = {
    ownerId: '0',
    limit: 500 as const,
    range: { startMs: 1, endMs: 10000 },
  }
  const rows = Array.from({ length: 2200 }, (_, i) => ({
    peerId: String(i + 1),
    time: 2000 + Math.floor(i / 4),
    slot: table.intern(`${String(i + 1)}:1`, 0),
  }))

  for (const row of rows) {
    table.update(row.slot, row.time, 'incoming', 'reply', 1)
  }

  for (const limit of [500, 500, 1000, 500, 1000]) {
    const result = table.finish(q, limit, true)
    const expected = rows
      .toSorted((a, b) => b.time - a.time || (a.peerId < b.peerId ? -1 : 1))
      .slice(0, limit)

    expect(result.ranking.map(r => r.peerId)).toEqual(
      expected.map(r => r.peerId),
    )
    const row = expected[0]!

    table.update(row.slot, row.time, 'incoming', 'reply', -1)
    row.time = 1
    table.update(row.slot, row.time, 'incoming', 'reply', 1)
  }
})

test('drops a cached checkpoint as soon as the retention cutoff passes its timestamp', async () => {
  const db = await getCircleDatabase()
  const now = Date.now()
  const ownerId = '810034'
  const range = { startMs: now - 1000, endMs: now }
  const queue = createCircleQueryScheduler(undefined, () => 0)

  await db.put('runs', {
    ownerId,
    range,
    source: 'mentions',
    runId: 'old',
    status: 'end',
    pages: 0,
    posts: 0,
    excluded: 0,
    url: 'https://x.com/',
    updatedAtMs: now - RETENTION_MS,
  })
  using clock = vi.spyOn(Date, 'now').mockReturnValue(now)

  try {
    expect((await queue.request({ ownerId, range }, 'a'))?.runs).toHaveLength(1)
    clock.mockReturnValue(now + 1)
    expect((await queue.request({ ownerId, range }, 'b'))?.runs).toHaveLength(0)
  } finally {
    queue.clearSnapshot()
    await clearCircleAccount(ownerId)
  }
})

test('skips unallocated blocks when a compacted window replays a small active slice', () => {
  const table = createRankingTable('0')

  for (let i = 1; i <= 4096; i++) {
    table.update(table.intern(`${i}:`, 0), i, 'incoming', 'reply', 1)
  }

  expect(table.trim(20000)).toBe(true)
  expect(table.beginReplay()).toBe(true)

  for (let i = 3000; i <= 3600; i++) {
    table.update(i, i, 'incoming', 'reply', 1)
  }

  const result = table.finish({
    ownerId: '0',
    limit: 500,
    range: { startMs: 3000, endMs: 3601 },
  })

  expect(result.participants).toBe(601)
  expect(result.ranking[0]?.peerId).toBe('3600')
  expect(result.ranking.at(-1)?.peerId).toBe('3101')
})

test('prepends descending new slots and reselects on ties, re-entry and an exhausted prefix', () => {
  const table = createRankingTable('0')
  const q = {
    ownerId: '0',
    limit: 1000 as const,
    range: { startMs: 1, endMs: 100000 },
  }
  const rows = new Map<number, number>()

  function add(id: number, time: number) {
    const slot = table.intern(`${String(id)}:`, 0)

    table.update(slot, time, 'incoming', 'mention', 1)
    rows.set(id, time)
  }

  function check() {
    const sorted = Array.from(rows).sort(
      ([a, ta], [b, tb]) => tb - ta || (String(a) < String(b) ? -1 : 1),
    )

    expect(
      table.finish(q, undefined, true).ranking.map(r => [r.peerId, r.lastMs]),
    ).toEqual(sorted.slice(0, 1000).map(([id, time]) => [String(id), time]))
  }

  for (let i = 1; i <= 2400; i++) {
    add(i, i)
  }

  check()

  for (const n of [2401, 2438, 2475]) {
    for (let i = 0; i < 37; i++) {
      add(n + i, n + 36 - i)
    }

    check()
  }

  add(2512, 2512)
  add(2513, 2512)
  check()

  for (let i = 2200; i <= 2513; i++) {
    table.update(i, rows.get(i)!, 'incoming', 'mention', -1)
    rows.delete(i)
  }

  add(2350, 8888)
  check()
})

test.each([8, 9, 17, 18, 19, 25])(
  'selects tied %i-digit IDs lexically across limb and block boundaries',
  width => {
    const table = createRankingTable('0')
    const ids = Array.from({ length: 3000 }, (_, i) =>
      String(((i * 127) % 3000) + 1).padStart(width, '0'),
    )

    for (const id of ids) {
      table.update(table.intern(`${id}:`, 0), 1234, 'incoming', 'reply', 1)
    }

    const q = {
      ownerId: '0',
      limit: 1000 as const,
      range: { startMs: 1, endMs: 4000 },
    }

    expect(table.finish(q, undefined, true).ranking.map(r => r.peerId)).toEqual(
      ids.toSorted().slice(0, 1000),
    )

    for (const id of ['1', '00', '01', '1000000000000000000000000']) {
      ids.push(id)
      table.update(table.intern(`${id}:`, 0), 1234, 'outgoing', 'mention', 1)
    }

    expect(table.finish(q, undefined, true).ranking.map(r => r.peerId)).toEqual(
      ids.toSorted().slice(0, 1000),
    )
  },
)

test('restores singleton counters after repeated events leave, including a repaired latest timestamp', () => {
  const table = createRankingTable('0')
  const query = {
    ownerId: '0',
    limit: 500 as const,
    range: { startMs: 1, endMs: 10000 },
  }

  for (let i = 1; i <= 3000; i++) {
    table.update(table.intern(`${String(i)}:`, 0), i, 'incoming', 'quote', 1)
  }

  const initial = table.finish(query, undefined, true)

  for (const i of [2980, 2990]) {
    table.update(i, i === 2980 ? 1 : 7000, 'outgoing', 'repost', 1)
    const expanded = table.finish(query, undefined, true)

    expect(expanded.mutual).toBe(1)
    table.update(i, i === 2980 ? 1 : 7000, 'outgoing', 'repost', -1)

    for (const slot of table.dirty) {
      table.restoreLatest(slot, i)
    }

    for (const slot of table.dirty) {
      table.collapseSingle(slot)
    }

    table.dirty.clear()
    expect(table.finish(query, undefined, true)).toEqual(initial)
  }
})

test('widens a candidate slot past 65535 and reuses the rebuilt index during consecutive extensions', () => {
  const range = { startMs: 1, endMs: 65536 }
  const window = createRankingWindow(range)
  const table = createRankingTable('0')
  const query = { ownerId: '0', limit: 1000 as const, range }

  for (let i = 1; i <= 65535; i++) {
    table.update(table.intern(`${String(i)}:`, 0), i, 'incoming', 'mention', 1)
  }

  table.finish(query, undefined, true)
  window.publish(table, range)
  const bytes = table.bytes

  window.publish(table, range)
  expect(table.bytes).toBeLessThan(bytes - 128000)
  expect(table.intern('65535:', 0)).toBe(65535)
  const next = table.intern('65536:', 0)

  table.update(next, 65536, 'incoming', 'mention', 1)
  expect(table.finish(query, undefined, true).ranking[0]?.peerId).toBe('65536')
  window.publish(table, { ...range, endMs: 65537 })
  const after = table.bytes

  window.publish(table, range)
  expect(table.bytes).toBe(after)
})

test('safely combines compact millisecond pages on either side of the 16-bit boundary', () => {
  const range = { startMs: 1, endMs: 100000 }
  const window = createRankingWindow(range)
  const table = createRankingTable('0')

  for (const t of [1, 65536, 65537]) {
    const page = window.capture('a', 1, t, t)!

    expect(page.times).toBeInstanceOf(Uint16Array)
    window.publish(table, range)
  }

  const page = window.pages.get('a')![0]!

  expect(page.times).toBeInstanceOf(Uint32Array)
  expect(Array.from(page.times)).toEqual([65536, 65535, 0])
})

test('preserves ties and repairs latest timestamps across eight concurrent streams and repeated shifts', async () => {
  const ownerId = '813815'
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking', 'readwrite')
  const start = Date.now() - 10000
  const kinds = ['mention', 'quote', 'reply', 'repost'] as const
  const rows = Array.from({ length: 6400 }, (_, i) => {
    const n = i % 3121

    return {
      ownerId,
      peerId: String(n + 1).padStart([6, 9, 18, 19, 25][n % 5]!, '0'),
      actionPostId: String(i + 1),
      occurredAtMs: start + Math.floor(i / 400),
      direction: i % 2 ? ('incoming' as const) : ('outgoing' as const),
      kind: kinds[(i >>> 1) % 4]!,
      sources: ['mentions' as const],
    }
  })

  await Promise.all(rows.map(row => tx.store.put(row, getRankingKey(row))))
  await tx.done
  const window = createRankingWindow({ startMs: start, endMs: start + 16 })

  try {
    for (const [lo, hi] of [
      [0, 16],
      [4, 10],
      [7, 15],
      [5, 16],
      [0, 7],
      [0, 16],
    ] as const) {
      const query = {
        ownerId,
        range: { startMs: start + lo, endMs: start + hi },
        limit: 1000 as const,
      }
      const result = await readCircle(query, undefined, undefined, { window })

      expect(result).toMatchObject(aggregateInteractions(rows, query))
    }

    expect(window.table).toBeDefined()
    window.accountProfiles(1536 * 1024)
    expect(window.table).toBeUndefined()
    expect(window.profiles.size).toBe(0)
    expect(window.remaining).toBe(-1)
  } finally {
    await clearCircleAccount(ownerId)
  }
})

test('allocates intermediate hash capacities only after the 80 percent threshold', () => {
  const table = createRankingTable('0')
  const sizes = new Map([
    [13108, 142592],
    [13109, 175360],
    [20000, 234496],
    [26215, 285184],
    [26216, 350720],
  ])

  const actual = new Map<number, number>()

  for (let i = 1; i <= 26216; i++) {
    table.update(table.intern(`${String(i)}:`, 0), i, 'incoming', 'reply', 1)

    if (sizes.has(i)) {
      actual.set(i, table.bytes)
    }
  }

  expect(actual).toEqual(sizes)
})

test('restores evicted buckets incrementally without widening a 65535-peer dictionary on hits', () => {
  const table = createRankingTable('0')
  const key = (i: number) => `${String(i)}000000000:`

  for (let i = 1; i <= 65535; i++) {
    table.intern(key(i), 0)
  }

  const initial = table.bytes

  expect(table.trim(initial - 1)).toBe(true)
  expect(table.bytes).toBe(initial - 81920 * 2)

  for (const i of [1, 65535, 64511, 30000, 2000, 64000]) {
    expect(table.intern(key(i), 0)).toBe(i)
    expect(table.bytes).toBe(initial)
  }

  expect(table.intern(key(65536), 0)).toBe(65536)
  expect(table.intern(key(1), 0)).toBe(1)
  expect(table.bytes).toBeGreaterThan(initial)
})

test('retains inserted and unindexed peers through repeated partial index eviction', () => {
  const table = createRankingTable('0')

  for (let i = 1; i <= 40000; i++) {
    table.intern(`${String(i)}:`, 0)
  }

  for (let pass = 0; pass < 3; pass++) {
    table.releaseIndex()
    const id = 40001 + pass

    expect(table.intern(`${String(id)}:`, 0)).toBe(id)
    expect(table.intern('1:', 0)).toBe(1)
    expect(table.intern(`${String(id)}:`, 0)).toBe(id)
    expect(table.trim(table.bytes - 1)).toBe(true)
  }

  for (let i = 1; i <= 40003; i++) {
    expect(table.intern(`${String(i)}:`, 0)).toBe(i)
  }
})

test('recycles empty counter groups when other blocks still have repeated peers', () => {
  const table = createRankingTable('0')

  for (let i = 1; i <= 4096; i++) {
    table.update(table.intern(`${String(i)}:`, 0), i, 'incoming', 'mention', 1)
  }

  table.update(1, 1, 'incoming', 'mention', 1)

  for (let i = 1025; i <= 4096; i += 128) {
    for (let j = 0; j < 10; j++) {
      table.update(i, 1, 'outgoing', 'reply', 1)
      table.update(i, 1, 'outgoing', 'reply', -1)
    }
  }

  const result = table.finish({
    ownerId: '0',
    range: { startMs: 1, endMs: 4097 },
  })

  expect(result.mutual).toBe(0)
  expect(result.totals.total).toBe(4097)
  expect(result.ranking[0]).toMatchObject({
    peerId: '1',
    total: 2,
    incoming: 2,
  })
  expect(table.bytes).toBeLessThan(80000)
})

test('replays regular pages with tied and irregular times through removals and latest-time repair', async () => {
  const ownerId = '9948123'
  const start = Date.now() - 20000
  const rows = Array.from({ length: 2400 }, (_, i) => ({
    ownerId,
    actionPostId: String(i + 1),
    peerId: String((i % 1100) + 2),
    occurredAtMs: start + (i < 800 ? 0 : i < 1600 ? i * 2 : i * 2 + (i % 3)),
    direction: 'incoming' as const,
    kind: 'reply' as const,
    sources: ['posts' as const],
  }))
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking', 'readwrite')

  await Promise.all(rows.map(row => tx.store.put(row, getRankingKey(row))))
  await tx.done
  const range = { startMs: start, endMs: start + 5000 }
  const window = createRankingWindow(range)

  try {
    for (const [lo, hi] of [
      [0, 5000],
      [1, 4990],
      [0, 1600],
      [1, 3200],
      [0, 5000],
    ] as const) {
      const query = {
        ownerId,
        limit: 1000 as const,
        range: { startMs: start + lo, endMs: start + hi },
      }

      expect(
        await readCircle(query, undefined, undefined, {
          window,
          batchSize: 400,
        }),
      ).toMatchObject(aggregateInteractions(rows, query))
    }

    expect(
      [...window.pages.values()].flat().some(page => page.intervalMs === 0),
    ).toBe(true)
  } finally {
    await clearCircleAccount(ownerId)
  }
})

test.each([2, 50])(
  'bounds large avatar reads at stride %i while preserving misses and display order',
  async stride => {
    const ownerId = String(331212 + stride)
    const start = Date.now() - 2000
    const db = await getCircleDatabase()
    const tx = db.transaction(['ranking', 'profiles'], 'readwrite')
    const avatarUrl = 'https://pbs.twimg.com/'.padEnd(2048, 'x')

    for (let i = 0; i < 1000; i++) {
      const peerId = String(100000 + i * stride)
      const row = {
        ownerId,
        peerId,
        actionPostId: String(i + 1),
        occurredAtMs: start + 1000 - i,
        direction: 'incoming' as const,
        kind: 'reply' as const,
        sources: ['posts' as const],
      }

      await tx.objectStore('ranking').add(row, getRankingKey(row))

      if (i % 4) {
        await tx
          .objectStore('profiles')
          .add({ ownerId, userId: peerId, avatarUrl, updatedAtMs: start })
      }
    }

    await tx.done
    const range = { startMs: start, endMs: start + 1001 }
    const window = createRankingWindow(range)

    using ranges = vi.spyOn(IDBObjectStore.prototype, 'getAll')

    try {
      const result = await readCircle(
        { ownerId, range, limit: 1000 },
        undefined,
        undefined,
        { window },
      )

      expect(
        result.ranking.every(
          (peer, i) =>
            peer.peerId === String(100000 + i * stride)
            && (i % 4 ? peer.profile?.userId === peer.peerId : !peer.profile),
        ),
      ).toBe(true)
      expect(window.profiles.size).toBeLessThan(100)
      const sizes = ranges.mock.calls.map(([, limit]) => Number(limit))

      expect(sizes.length > 0).toBe(stride === 2)
      expect(sizes.slice(2).every(limit => limit <= 96)).toBe(true)
    } finally {
      await clearCircleAccount(ownerId)
    }
  },
)

test('orders mixed widths by decimal text including zero-padded prefixes at every limb boundary', () => {
  const table = createRankingTable('8888888888888888888888888')
  const ids = new Set<string>()

  for (let width = 1; width <= 25; width++) {
    for (const digit of ['0', '1', '5', '9']) {
      ids.add(digit.repeat(width))
      ids.add(digit.padEnd(width, '0'))
      ids.add(digit.padStart(width, '0'))
    }

    for (let j = 1; j <= 24; j++) {
      ids.add(
        String(1000000000 + 7919 * j)
          .repeat(3)
          .slice(-width),
      )
    }
  }

  for (const id of ids) {
    table.update(table.intern(`${id}:`, 0), 100, 'incoming', 'reply', 1)
  }

  const query = {
    ownerId: '8888888888888888888888888',
    limit: 1000 as const,
    range: { startMs: 1, endMs: 101 },
  }

  expect(table.finish(query).ranking.map(peer => peer.peerId)).toEqual(
    [...ids].sort(),
  )
})

test('keeps two full streams within the combined key budget and replays both half-open edges', async () => {
  const ownerId = '1789234'
  const start = Date.now() - 10000
  const db = await getCircleDatabase()
  const tx = db.transaction('ranking', 'readwrite')
  const events = Array.from({ length: 4000 }, (_, i) => ({
    ownerId,
    peerId: String(100000 + i * 50),
    actionPostId: String(i + 1),
    occurredAtMs: start + i,
    direction: i % 2 ? ('incoming' as const) : ('outgoing' as const),
    kind: 'mention' as const,
    sources: ['mentions' as const],
  }))

  await Promise.all(events.map(row => tx.store.add(row, getRankingKey(row))))
  await tx.done
  const range = { startMs: start, endMs: start + 4000 }
  const window = createRankingWindow(range)
  const query = { ownerId, range, limit: 1000 as const }

  using pages = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys')

  try {
    const first = await readCircle(query, undefined, undefined, { window })

    expect(first).toMatchObject(aggregateInteractions(events, query))
    const sizes = pages.mock.calls.map(([, count]) => count)

    expect(sizes.slice(0, 8)).toEqual(Array.from({ length: 8 }, () => 256))
    expect(sizes.filter(size => size === 1024)).toHaveLength(4)
    pages.mockClear()
    const shifted = {
      ...query,
      range: { startMs: start + 1, endMs: start + 3963 },
    }

    expect(
      await readCircle(shifted, undefined, undefined, { window }),
    ).toMatchObject(aggregateInteractions(events, shifted))
    expect(pages).not.toHaveBeenCalled()
  } finally {
    await clearCircleAccount(ownerId)
  }
})
