import * as v from 'valibot'
import { expect, test, vi } from 'vitest'
import { createCircleQueryScheduler } from '~/features/interaction-circle/utils/queryScheduler'
import { readCircle } from '~/features/interaction-circle/utils/repository'
import { CircleCommandSchema } from '~/schemas/interaction-circle/messages'
import 'fake-indexeddb/auto'

const query = {
  ownerId: '1',
  range: { startMs: Date.now() - 1000, endMs: Date.now() + 1 },
}

type Snapshot = Awaited<ReturnType<typeof readCircle>>

test('shares equal filters independently of order and detaches only the cancelled page', async () => {
  const delayed = Promise.withResolvers<Snapshot>()
  const read = vi.fn<typeof readCircle>().mockReturnValue(delayed.promise)
  const queue = createCircleQueryScheduler(read)
  const first = queue.request({ ...query, excludedIds: ['2', '3'] }, 'A')
  const second = queue.request({ ...query, excludedIds: ['3', '2'] }, 'B')

  queue.cancel('A')
  expect(await first).toBeUndefined()
  expect(read.mock.calls[0]?.[1]?.aborted).toBe(false)
  delayed.resolve(await readCircle(query))
  expect((await second)?.participants).toBe(0)
  expect(read).toHaveBeenCalledTimes(1)
  await queue.request(query, 'A')
  expect(read).toHaveBeenCalledTimes(2)
})

test('a burst leaves one reader and only the last queued snapshot', async () => {
  const delayed = Promise.withResolvers<Snapshot>()
  const read = vi
    .fn<typeof readCircle>()
    .mockReturnValueOnce(delayed.promise)
    .mockImplementation(readCircle)
  const queue = createCircleQueryScheduler(read)
  const first = queue.request(query, 'tab')
  const burst = Array.from({ length: 100 }, (_, i) =>
    queue.request(
      {
        ...query,
        range: { ...query.range, startMs: query.range.startMs - i - 1 },
      },
      'tab',
    ),
  )

  expect(read.mock.calls[0]?.[1]?.aborted).toBe(true)
  expect(await first).toBeUndefined()
  expect(await Promise.all(burst.slice(0, -1))).toEqual(
    Array.from({ length: 99 }, () => undefined),
  )
  expect(read).toHaveBeenCalledTimes(1)
  delayed.reject(new Error('cancelled'))
  expect((await burst.at(-1))?.participants).toBe(0)
  expect(read).toHaveBeenCalledTimes(2)
  expect(read.mock.calls[1]?.[0].range.startMs).toBe(query.range.startMs - 100)
})

test('late cancellation cannot release a replacement with the same filters', async () => {
  const queue = createCircleQueryScheduler()
  const first = queue.request(query, 'A', 0, 'old')
  const next = queue.request(query, 'A', 0, 'new')

  queue.cancel('A', 'old')
  expect(await first).toBeUndefined()
  expect(await next).toBeDefined()
})

test('a failed read releases the queue and never shares across generation or owner changes', async () => {
  const read = vi
    .fn<typeof readCircle>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(readCircle)
  const queue = createCircleQueryScheduler(read)
  const first = queue.request(query, 'A')
  const later = queue.request(query, 'B', 1)
  const other = queue.request({ ...query, ownerId: '2' }, 'C')

  await expect(first).rejects.toThrow('offline')
  await expect(Promise.all([later, other])).resolves.toHaveLength(2)
  expect(read).toHaveBeenCalledTimes(3)
})

test('strict cancellation accepts only an exact request token', () => {
  const message = {
    type: 'circle-cancel-query',
    requestId: crypto.randomUUID(),
  }

  expect(v.is(CircleCommandSchema, message)).toBe(true)
  expect(v.is(CircleCommandSchema, { ...message, ownerId: '2' })).toBe(false)
  expect(v.is(CircleCommandSchema, { ...message, requestId: 'bad' })).toBe(
    false,
  )
})

test('an aborted database read does not poison the next transaction', async () => {
  const controller = new AbortController()
  const read = readCircle(query, controller.signal)

  controller.abort()
  await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  await expect(readCircle(query)).resolves.toMatchObject({ participants: 0 })
})

test('keeps a larger late subscriber queued if the first profile prefix is too short', async () => {
  const base = await readCircle(query)
  const snapshot = (count: number) => ({
    ...base,
    participants: 100,
    ranking: Array.from({ length: count }, (_, i) => ({
      peerId: String(i),
      lastMs: i,
      profile: undefined,
      ...base.totals,
    })),
  })
  const delayed = Promise.withResolvers<Snapshot>()
  const read = vi
    .fn<typeof readCircle>()
    .mockImplementationOnce((_query, _signal, capacity) => {
      expect(capacity?.()).toBe(50)

      return delayed.promise
    })
    .mockImplementationOnce(async (_query, _signal, capacity) =>
      snapshot(capacity!()),
    )
  const queue = createCircleQueryScheduler(read)
  const first = queue.request({ ...query, limit: 50 }, 'a')
  const late = queue.request({ ...query, limit: 100 }, 'b')
  const cancelled = queue.request({ ...query, limit: 500 }, 'c')

  queue.cancel('c')
  delayed.resolve(snapshot(50))
  expect((await first)?.ranking).toHaveLength(50)
  expect((await late)?.ranking).toHaveLength(100)
  expect(await cancelled).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(2)
})

test('canonicalizes explicit default kinds and ignores duplicate kinds for concurrent readers', async () => {
  const read = vi.fn(readCircle)
  const queue = createCircleQueryScheduler(read)

  await Promise.all([
    queue.request(query, 'a'),
    queue.request(
      { ...query, kinds: ['mention', 'quote', 'reply', 'repost'] },
      'b',
    ),
  ])
  expect(read).toHaveBeenCalledOnce()
  await Promise.all([
    queue.request({ ...query, kinds: ['reply'] }, 'a'),
    queue.request({ ...query, kinds: ['reply', 'reply'] }, 'b'),
  ])
  expect(read).toHaveBeenCalledTimes(2)
})

test('bounds reuse across 1000 page lifetimes and releases expired or invalidated snapshots', async () => {
  const empty = await readCircle(query)
  const rows = Array.from({ length: 600 }, (_, i) => ({
    ...empty.totals,
    peerId: String(i + 2),
    lastMs: query.range.startMs,
    profile: undefined,
  }))
  const read = vi
    .fn<typeof readCircle>()
    .mockImplementation(async (_query, _signal, getCapacity) => ({
      ...empty,
      participants: rows.length,
      ranking: rows.slice(0, getCapacity!()),
    }))
  let generation = 0
  const queue = createCircleQueryScheduler(read, () => generation)

  vi.useFakeTimers()

  try {
    for (let i = 0; i < 1000; i++) {
      const page = String(i)
      const excludedIds = [String((i % 50) + 2)]
      const result = await queue.request(
        { ...query, limit: 50, excludedIds },
        page,
        generation,
      )

      expect(result?.ranking).toHaveLength(50)
      expect(
        result?.ranking.some(row => excludedIds.includes(row.peerId)),
      ).toBe(false)
      queue.cancel(page)
    }

    expect(read).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(1)
    const cancelled = queue.request(
      { ...query, limit: 50 },
      'next',
      generation,
      'old',
    )

    queue.cancel('next', 'old')
    expect(await cancelled).toBeUndefined()
    const large = await queue.request(
      { ...query, limit: 200 },
      'next',
      generation,
    )

    expect(large?.ranking).toHaveLength(200)
    expect(read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5001)
    expect(vi.getTimerCount()).toBe(0)
    await queue.request(query, 'next', generation)
    expect(read).toHaveBeenCalledTimes(3)
    generation++
    await queue.request(query, 'next', generation)
    await queue.request({ ...query, ownerId: '3' }, 'next', generation)
    await queue.request({ ...query, direction: 'incoming' }, 'next', generation)
    await queue.request(query, 'next', generation)
    expect(read).toHaveBeenCalledTimes(7)
    queue.clearSnapshot()
    expect(vi.getTimerCount()).toBe(0)

    for (let i = 0; i < 2; i++) {
      await queue.request({ ...query, limit: 500 }, 'large', generation)
      await queue.request(query, 'portraits', -1)
    }

    expect(read).toHaveBeenCalledTimes(11)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    queue.clearSnapshot()
    vi.useRealTimers()
  }
})

test('never replays a ranking across the rolling retention boundary or a failed read', async () => {
  const base = await readCircle(query)
  const read = vi
    .fn<typeof readCircle>()
    .mockRejectedValueOnce(new Error('failed'))
    .mockImplementation(async (_query, _signal, capacity) => {
      capacity!()

      return base
    })
  const queue = createCircleQueryScheduler(read, () => 0)
  const request = { ownerId: '1', range: { startMs: 1, endMs: Date.now() } }

  await expect(queue.request(request, 'a')).rejects.toThrow('failed')
  await queue.request(request, 'a')
  await queue.request(request, 'a')
  expect(read).toHaveBeenCalledTimes(3)
})

test('serves metadata during a blocked scan without starting a second event scan', async () => {
  const blocked = Promise.withResolvers<Snapshot>()
  const read = vi
    .fn<typeof readCircle>()
    .mockReturnValueOnce(blocked.promise)
    .mockImplementation(readCircle)
  const queue = createCircleQueryScheduler(read)
  const first = queue.request(query, 'first')
  const second = queue.request({ ...query, ownerId: '2' }, 'second')
  const empty = queue.request({ ...query, kinds: [] }, 'empty')

  expect(read).toHaveBeenCalledTimes(2)
  expect(read.mock.calls[1]![0].kinds).toEqual([])
  const metadata = await empty

  expect(metadata?.participants).toBe(0)
  blocked.resolve(metadata!)
  await Promise.all([first, second])
  expect(read).toHaveBeenCalledTimes(3)
})

test('serves a cached ranking while an unrelated event scan is blocked', async () => {
  const result = await readCircle(query)
  const blocked = Promise.withResolvers<Snapshot>()
  const read = vi
    .fn<typeof readCircle>()
    .mockResolvedValueOnce(result)
    .mockReturnValueOnce(blocked.promise)
  const queue = createCircleQueryScheduler(read, () => 0)

  await queue.request(query, 'initial')
  const scan = queue.request({ ...query, ownerId: '22' }, 'busy')
  const hit = queue.request(query, 'fast')
  const cancelled = queue.request(query, 'closed')

  queue.cancel('closed')
  expect(await cancelled).toBeUndefined()
  expect(await hit).toBe(result)
  expect(read).toHaveBeenCalledTimes(2)
  blocked.resolve(result)
  await scan
  queue.clearSnapshot()
})
