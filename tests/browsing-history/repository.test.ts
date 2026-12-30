import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import { summarizeDownloads } from '~/features/browsing-history/utils/downloadLinks'
import { formatDay } from '~/features/browsing-history/utils/filters'
import {
  countVisits,
  expireVisits,
  getDefaults,
  linkDownloads,
  openHistory,
  pruneDownloadLinks,
  queryVisits,
  readTasks,
  recordVisit,
  updateHistory,
  updateVisitMedia,
} from '~/features/browsing-history/utils/repository'
import {
  initializeReadPosts,
  updateActivity,
} from '~/features/browsing/utils/repository'
import { ACTIVITY_ACTIONS } from '~/schemas/browsing-history/activity'
import 'fake-indexeddb/auto'
import type { DownloadRecord } from '~/features/downloads/types'
import type {
  Observation,
  VisitFilters,
} from '~/schemas/browsing-history/model'

const filters: VisitFilters = { query: '', kind: '', behavior: '' }
const now = Date.now()
const event: Observation = {
  viewerId: '1',
  postId: '123',
  author: 'Mori',
  excerpt: 'Along the coast',
  media: [
    { kind: MEDIA_KINDS.photo, id: '111' },
    { kind: MEDIA_KINDS.photo, id: '222' },
    { kind: MEDIA_KINDS.photo },
  ],
  action: 'view',
  at: now,
  revision: 1,
  center: true,
  source: 'home',
}

async function enable(viewerId: string) {
  const defaults = getDefaults({ viewerId, handle: `reader${viewerId}` })

  expect(defaults).toMatchObject({
    enabled: false,
    paused: false,
    playback: false,
    excerpts: true,
    days: 30,
  })
  const prefs = { ...defaults, enabled: true }

  expect(await updateHistory(prefs)).toBe(true)

  return {
    ...prefs,
    revision: 1,
  }
}

test('merges only same-day events for one account and preserves newer values when delivery is reversed', async () => {
  expect(await recordVisit(event)).toBe(false)
  const prefs = await enable('1')

  await enable('11')
  const previous = new Date(now)

  previous.setDate(previous.getDate() - 1)
  await recordVisit({ ...event, at: previous.getTime() })
  await recordVisit({ ...event, viewerId: '11' })
  await recordVisit(event)
  await recordVisit({ ...event, action: 'open', at: now - 1, excerpt: 'stale' })
  expect(await recordVisit({ ...event, action: 'play' })).toBe(false)
  const page = await queryVisits('1', filters, [])

  expect(page.visits).toHaveLength(2)
  expect(page.visits[0]).toMatchObject({
    excerpt: event.excerpt,
    last: now,
    opened: now - 1,
  })
  expect(page.visits[1]?.opened).toBeUndefined()
  expect(page.positions[0]?.postId).toBe('123')
  expect(await countVisits('11', {})).toBe(1)
  expect(await updateHistory(prefs, {}, 1)).toBe(false)
  expect(await updateHistory(prefs, {}, 2)).toBe(true)
  expect(await recordVisit(event)).toBe(false)
  expect(await queryVisits('1', filters, [])).toMatchObject({
    total: 0,
    positions: [],
  })
  expect(await countVisits('11', {})).toBe(1)
})
test('uses retention by local day, preserves paused data, and clears fields independently', async () => {
  const prefs = await enable('2')
  const visit = { ...event, viewerId: '2' }

  for (const delta of [0, 6, 7, 29, 30]) {
    const day = new Date(now)

    day.setDate(day.getDate() - delta)
    await recordVisit({ ...visit, at: day.getTime() })
  }

  expect(await countVisits('2', {})).toBe(4)
  const shorter = { ...prefs, days: 7 as const, paused: true }
  const range = { to: formatDay(now, -7) }

  expect(await countVisits('2', range)).toBe(2)
  expect(await updateHistory(shorter, range, 2)).toBe(true)
  expect(await recordVisit({ ...visit, revision: 2 })).toBe(false)
  expect(
    await updateHistory(
      {
        ...shorter,
        revision: 2,
        paused: false,
        excerpts: false,
        playback: true,
      },
      {},
      2,
      'excerpt',
    ),
  ).toBe(true)
  await recordVisit({ ...visit, revision: 3, action: 'play' })
  const results = await queryVisits('2', { ...filters, behavior: 'played' }, [])

  expect(results.total).toBe(1)
  expect(results.visits[0]?.excerpt).toBeUndefined()
})
test('paginates by time and post without ties, and intersects type, search and behavior', async () => {
  await enable('3')

  for (let index = 0; index < 51; index++) {
    await recordVisit({
      ...event,
      viewerId: '3',
      postId: String(index + 100),
      action: index ? 'view' : 'open',
    })
  }

  const page = await queryVisits('3', filters, [])
  const next = await queryVisits('3', filters, [], page.cursor)

  expect(page.visits).toHaveLength(50)
  expect(next.visits.map(item => item.postId)).toEqual(['100'])
  expect(next.cursor).toBeUndefined()

  for (const query of [
    '@mori',
    'COAST',
    '100',
    'https://twitter.com/mori/status/100?s=1',
  ]) {
    expect(
      (
        await queryVisits(
          '3',
          { query, kind: MEDIA_KINDS.photo, behavior: 'opened' },
          [],
        )
      ).total,
    ).toBe(1)
  }

  expect(
    (await queryVisits('3', { ...filters, query: '@mor' }, [])).total,
  ).toBe(0)
  expect((await queryVisits('3', { ...filters, kind: 'text' }, [])).total).toBe(
    0,
  )
})
test('only attaches new owned downloads to existing visits, counts each position once and clears links independently', async () => {
  const prefs = await enable('4')
  const record: DownloadRecord = {
    id: -1,
    queueId: -1,
    startedAt: now,
    filename: 'test.jpg',
    state: 'queued',
    request: {
      type: 'file-task',
      kind: MEDIA_KINDS.photo,
      postId: '123',
      mediaIndex: 1,
      mediaId: '111',
    },
  }

  await linkDownloads(prefs, [record])
  expect(await readTasks('4', [record])).toEqual([])
  await recordVisit({ ...event, viewerId: '4' })
  const duplicate = { ...record, id: -2, queueId: -2 }
  const poster: DownloadRecord = {
    ...record,
    id: -3,
    queueId: -3,
    request: {
      type: 'file-task',
      kind: MEDIA_KINDS.poster,
      postId: '123',
      mediaIndex: 2,
    },
  }
  const owned = [
    record,
    duplicate,
    poster,
    { ...record, id: -4, queueId: -4, archiveOwned: true },
  ]

  await linkDownloads(prefs, owned)
  const tasks = await readTasks(
    '4',
    owned.map(item => ({
      ...item,
      state: 'complete',
    })),
  )

  expect(tasks).toHaveLength(3)
  expect([...summarizeDownloads(event, tasks).completed]).toEqual([1])
  expect(summarizeDownloads(event, tasks).finished).toBe(false)
  const reordered = { ...event, media: [event.media[1]!, event.media[0]!] }

  expect([...summarizeDownloads(reordered, tasks).completed]).toEqual([2])
  expect([
    ...summarizeDownloads(
      reordered,
      tasks.map(task => ({
        ...task,
        mediaId: undefined,
      })),
    ).completed,
  ]).toEqual([])
  expect(await readTasks('4', [])).toEqual([])
  expect(await readTasks('4', owned)).toHaveLength(3)
  await pruneDownloadLinks(
    new Map([
      [-1, now],
      [-2, now + 1],
    ]),
  )
  expect(await readTasks('4', owned)).toHaveLength(1)
  expect(await countVisits('4', {})).toBe(1)
  await linkDownloads(prefs, [record])
  await updateHistory(prefs, {}, 1)
  expect(await readTasks('4', [record])).toEqual([])
})
test('evicts only the oldest daily posts above the limit per account', async () => {
  await enable('5')
  const db = await openHistory()
  const tx = db.transaction('visits', 'readwrite')
  const today = formatDay()

  for (let index = 0; index < 11; index++) {
    await tx.store.put({
      viewerId: '5',
      day: today,
      postId: String(index),
      first: now,
      last: now + index,
      media: [],
      source: 'home',
    })
  }

  await tx.done
  await expireVisits('5', 10)
  expect(await countVisits('5', {})).toBe(10)
  expect(await countVisits('5', { postId: '0' })).toBe(0)
})
test('seeks through equal timestamps and multiple search batches without duplicating posts', async () => {
  await enable('6')
  const db = await openHistory()
  const tx = db.transaction('visits', 'readwrite')

  for (let i = 0; i < 259; i++) {
    await tx.store.put({
      viewerId: '6',
      postId: String(i + 100),
      day: formatDay(now),
      first: now,
      last: now,
      source: 'home',
      media: [],
      excerpt: 'test',
    })
  }

  await tx.done

  for (const query of ['', 'test']) {
    const seen = new Set<string>()
    let cursor: [number, string] | undefined

    do {
      const result = await queryVisits('6', { ...filters, query }, [], cursor)

      expect(result.total).toBe(259)

      for (const visit of result.visits) {
        seen.add(visit.postId)
      }

      cursor = result.cursor
    } while (cursor)

    expect(seen.size).toBe(259)
  }

  expect(
    (await queryVisits('6', { ...filters, postId: '123' }, [])).total,
  ).toBe(1)
})
test('keeps reading positions by source when the same post opens on another route', async () => {
  await enable('7')
  const observation = { ...event, viewerId: '7' }

  await recordVisit(observation)
  await recordVisit({ ...observation, source: 'search', at: now + 1 })
  await recordVisit({
    ...observation,
    source: 'detail',
    action: 'open',
    at: now + 2,
  })
  const result = await queryVisits('7', filters, [])

  expect(result.visits[0]?.source).toBe('detail')
  expect(result.positions.map(item => [item.source, item.last])).toEqual([
    ['search', now + 1],
    ['home', now],
  ])
})

test('late media updates preserve visit times and never replace newer or deleted visits', async () => {
  const prefs = await enable('8')
  const visit = { ...event, viewerId: '8', action: 'open' as const, media: [] }
  const update = { ...visit, media: event.media }

  await recordVisit(visit)
  const before = await queryVisits('8', filters, [])

  expect(await updateVisitMedia(update)).toBe(true)
  const after = await queryVisits('8', filters, [])

  expect(after.visits).toEqual([{ ...before.visits[0], media: event.media }])
  expect(after.positions).toEqual([
    { ...before.positions[0], media: event.media },
  ])
  await recordVisit({ ...visit, at: now + 100 })
  expect(await updateVisitMedia(update)).toBe(false)
  expect(await updateHistory(prefs, {}, 1)).toBe(true)
  expect(
    await updateVisitMedia({ ...update, revision: 2, at: now + 100 }),
  ).toBe(false)
  expect(await countVisits('8', {})).toBe(0)
})

test('a scheduled sweep expires paused and disabled accounts across local midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })

  try {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59))

    for (const viewerId of ['9', '10']) {
      const prefs = await enable(viewerId)

      await recordVisit({
        ...event,
        viewerId,
        at: new Date(2026, 11, 25, 12).getTime(),
      })
      const paused = viewerId === '9'

      await updateHistory({ ...prefs, days: 7, enabled: paused, paused })
      expect(await countVisits(viewerId, {})).toBe(1)
    }

    vi.setSystemTime(new Date(2027, 0, 1))
    await expireVisits()

    for (const viewerId of ['9', '10']) {
      expect(await countVisits(viewerId, {})).toBe(0)
    }
  } finally {
    vi.useRealTimers()
  }
})

test('seeds read marks once without restoring cleared history or copying new visits', async () => {
  const viewerId = '909'

  await enable(viewerId)
  await recordVisit({ ...event, viewerId })
  await initializeReadPosts(viewerId, 30)
  const lookup = { action: ACTIVITY_ACTIONS.lookup, ids: [event.postId] }

  expect(await updateActivity(viewerId, lookup)).toEqual([event.postId])
  await updateActivity(viewerId, { action: ACTIVITY_ACTIONS.clearRead })
  await initializeReadPosts(viewerId, 30)
  expect(await updateActivity(viewerId, lookup)).toEqual([])
  expect(await countVisits(viewerId, {})).toBe(1)
})
