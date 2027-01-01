import { openDB } from 'idb'
import { expect, test, vi } from 'vitest'
import { getCircleRange } from '~/features/interaction-circle'
import { aggregateInteractions } from '~/features/interaction-circle/utils/aggregate'
import {
  clearCircleAccount,
  readAvatarTabs,
  readCircle,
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
  const db = await openDB('x-toolkit-interaction-circle')

  expect(await db.get('events', ['1', '11', '2'])).toMatchObject({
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
  expect(await db.count('events')).toBe(0)
  db.close()
})

test('migrates legacy avatar checkpoints once and isolates reused tab IDs and owners', async () => {
  const legacy = {
    tabId: 7,
    url: `https://x.com/old#xtk-circle-profile/${crypto.randomUUID()}`,
  }
  const current = {
    tabId: 7,
    url: `https://x.com/peer#xtk-circle-profile/${crypto.randomUUID()}`,
  }

  await saveAvatarTab('1', current)
  await saveAvatarTab('2', current)
  const db = await openDB('x-toolkit-interaction-circle')

  try {
    await db.add('avatarTabs', legacy, '1')
    await db.add(
      'avatarTabs',
      { ...legacy, createdAtMs: now - 91 * 86400000 },
      '3',
    )
    const recovered = await recoverCircleRuns()

    expect(recovered).toHaveLength(3)
    expect(recovered).toContainEqual({ ...legacy, avatarOwnerId: '1' })
    expect(await db.count('avatarTabs')).toBe(3)
    expect(await readAvatarTabs('1')).toHaveLength(2)
    expect(await recoverCircleRuns()).toEqual(expect.arrayContaining(recovered))

    await removeAvatarTab('1', legacy.tabId, legacy.url)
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
