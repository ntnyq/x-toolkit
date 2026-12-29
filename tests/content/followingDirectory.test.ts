import { expect, test } from 'vitest'
import {
  buildDirectoryExport,
  filterDirectory,
  getDirectoryRows,
} from '~/features/relationships/utils/directory'
import { parseFollowingPage } from '~/features/relationships/utils/following'
import {
  readSnapshots,
  updateSnapshot,
} from '~/features/relationships/utils/followingStore'
import 'fake-indexeddb/auto'
import type { FollowingSnapshot } from '~/features/relationships/types/following'

function snapshot(): FollowingSnapshot {
  return {
    viewerId: '1',
    handle: 'viewer',
    at: 1,
    allowed: [],
    members: [
      {
        id: '2',
        handle: 'Zulu',
        status: 'outgoing',
        followers: 0,
        name: '北方',
      },
      {
        id: '3',
        handle: 'alice',
        status: 'mutual',
        followers: 42,
        verified: true,
      },
      { id: '4', handle: 'Bob', status: 'unknown' },
      { id: '5', handle: 'cat', status: 'outgoing', followers: 7 },
    ],
  }
}

test('reads public profile details without dropping rows with invalid optional fields', () => {
  const url = new URL('https://x.com/i/api/graphql/test/Following')

  url.searchParams.set('variables', JSON.stringify({ userId: '1' }))
  const entries = ['2', '3'].map(id => ({
    entryId: `user-${id}`,
    content: {
      itemContent: {
        user_results: {
          result: {
            rest_id: id,
            core: { screen_name: `user${id}`, name: 'Display' },
            avatar: {
              image_url:
                id === '2'
                  ? 'https://pbs.twimg.com/profile_images/42/pic_normal.jpg'
                  : 'https://other.invalid/image',
            },
            is_blue_verified: true,
            relationship_counts: { followers: id === '2' ? 0 : -1 },
            relationship_perspectives: { following: true, followed_by: false },
          },
        },
      },
    },
  }))
  const instructions = [
    { entries },
    { type: 'TimelineTerminateTimeline', direction: 'Bottom' },
  ]
  const page = parseFollowingPage(url, {
    data: { user: { result: { timeline: { instructions } } } },
  })

  expect.assert(page.kind === 'page')
  expect(page.members[0]).toMatchObject({
    name: 'Display',
    followers: 0,
    verified: true,
    avatar: 'https://pbs.twimg.com/profile_images/42/pic_normal.jpg',
  })
  expect(page.members[1]?.avatar).toBeUndefined()
  expect(page.members[1]?.followers).toBeUndefined()
  expect(page.members[1]?.status).toBe('outgoing')
})

test('filters each view, searches names and handles, and keeps unknown counts last in both directions', () => {
  const data = snapshot()

  data.allowed = [
    { id: '2', handle: 'Zulu' },
    { id: '9', handle: 'former' },
  ]
  const rows = getDirectoryRows(data, 'following')

  expect(rows.map(item => item.id)).toEqual(['2', '3', '4', '5'])
  expect(getDirectoryRows(data, 'outgoing').map(item => item.id)).toEqual(['5'])
  expect(getDirectoryRows(data, 'allowed').map(item => item.id)).toEqual([
    '2',
    '9',
  ])
  expect(getDirectoryRows(data, 'unknown').map(item => item.id)).toEqual(['4'])
  expect(getDirectoryRows(data, 'mutual').map(item => item.id)).toEqual(['3'])
  expect(filterDirectory(rows, '北', 'order', false)[0]?.id).toBe('2')
  expect(filterDirectory(rows, '@ALIce', 'order', false)[0]?.id).toBe('3')
  expect(
    filterDirectory(rows, '', 'handle', false).map(item => item.id),
  ).toEqual(['3', '4', '5', '2'])
  expect(filterDirectory(rows, '', 'order', true).map(item => item.id)).toEqual(
    ['5', '4', '3', '2'],
  )
  expect(
    filterDirectory(rows, '', 'followers', false).map(item => item.id),
  ).toEqual(['3', '5', '2', '4'])
  expect(
    filterDirectory(rows, '', 'followers', true).map(item => item.id),
  ).toEqual(['2', '5', '3', '4'])
  expect(rows[0]?.id).toBe('2')
})

test('records only confirmed differences and preserves unrelated exceptions across bulk edits and resync', async () => {
  const data = snapshot()
  const read = async () =>
    (await readSnapshots()).find(item => item.viewerId === '1')!

  await updateSnapshot('1', data)
  await updateSnapshot('1', { ids: ['2', '3', '3', '5', '99'], allow: true })
  expect((await read()).allowed.map(item => item.id)).toEqual(['2', '3', '5'])
  expect((await read()).changes).toBeUndefined()
  await updateSnapshot('1', {
    ...data,
    at: 2,
    members: [
      { id: '2', handle: 'renamed', status: 'mutual' },
      { id: '3', handle: 'alice', status: 'outgoing' },
      { id: '4', handle: 'Bob', status: 'mutual' },
      { id: '6', handle: 'other', status: 'mutual' },
    ],
  })
  const saved = await read()

  expect(saved.changes?.map(item => [item.id, item.kind])).toEqual([
    ['2', 'followedBack'],
    ['3', 'stoppedFollowing'],
    ['6', 'added'],
    ['5', 'removed'],
  ])
  expect(saved.allowed[0]?.handle).toBe('renamed')
  expect(getDirectoryRows(saved, 'allowed')).toHaveLength(3)
  await updateSnapshot('1', { ids: ['2', '5'], allow: false })
  await updateSnapshot('1', {
    ...data,
    at: 3,
    members: saved.members.toReversed(),
  })
  expect((await read()).changes).toEqual(saved.changes)
  expect((await read()).allowed).toEqual([{ id: '3', handle: 'alice' }])
  await updateSnapshot('1', { ...data, at: 4, members: [] })
  const log = getDirectoryRows(await read(), 'changes')

  expect(log[0]?.date).toBe(new Date(4).toISOString())
  expect(log.at(-1)?.date).toBe(new Date(2).toISOString())
  await updateSnapshot('1', null)
  expect(await readSnapshots()).toEqual([])
})

test('exports every match, escapes CSV formulas and retains long IDs and event dates in JSON', async () => {
  const rows = Array.from({ length: 80 }, (_, i) => ({
    id: `9007199254740993${i}`,
    handle: `user${i}`,
    name: '=1,"test"',
    allowed: false,
    date: new Date(1).toISOString(),
    event: 'added' as const,
  }))
  const csv = await buildDirectoryExport(rows, 'csv').text()

  expect(csv.split('\r\n').filter(Boolean)).toHaveLength(81)
  expect(csv).toContain(`"'=1,""test"""`)
  expect(JSON.parse(await buildDirectoryExport(rows, 'json').text())).toEqual(
    rows,
  )
})

test('retains the latest thousand detections per viewer', async () => {
  const data = snapshot()

  await updateSnapshot('1', { ...data, members: [] })
  await updateSnapshot('1', {
    ...data,
    at: 2,
    members: Array.from({ length: 1001 }, (_, index) => ({
      id: String(index + 2),
      handle: `new${index}`,
      status: 'mutual' as const,
    })),
  })
  await updateSnapshot('1', { ...data, at: 3, members: [] })
  const [saved] = await readSnapshots()

  expect(saved?.changes).toHaveLength(1000)
  expect(
    saved?.changes?.every(item => item.kind === 'removed' && item.at === 3),
  ).toBe(true)
  await updateSnapshot('1', null)
})

test('labels follow-back history by ID across syncs, gaps, renames and renewed follows', async () => {
  const data = { ...snapshot(), viewerId: '91' }
  const read = async () =>
    (await readSnapshots()).find(item => item.viewerId === data.viewerId)!
  const labels = async () =>
    getDirectoryRows(await read(), 'outgoing').map(
      item => item.followBackHistory,
    )

  await updateSnapshot('91', data)
  expect(await labels()).toEqual(['unknown', 'unknown'])
  await updateSnapshot('91', { id: '2', allow: true })
  await updateSnapshot('91', { id: '2', allow: false })
  expect(await labels()).toEqual(['unknown', 'unknown'])
  const outgoing = data.members.map(item => ({
    ...item,
    status: 'outgoing' as const,
    handle: `new${item.id}`,
  }))

  await updateSnapshot('91', { ...data, at: 2, members: outgoing })
  expect(await labels()).toEqual([
    'neverObserved',
    'formerlyMutual',
    'unknown',
    'neverObserved',
  ])
  const rows = getDirectoryRows(await read(), 'outgoing')

  expect(await buildDirectoryExport(rows, 'csv').text()).toContain(
    'formerlyMutual',
  )
  expect(
    JSON.parse(await buildDirectoryExport(rows, 'json').text())[0]
      .followBackHistory,
  ).toBe('neverObserved')
  await updateSnapshot('91', {
    ...data,
    at: 3,
    members: outgoing.map(item => ({
      ...item,
      status: 'unknown',
    })),
  })
  await updateSnapshot('91', { ...data, at: 4, members: outgoing })
  expect(await labels()).toEqual([
    'unknown',
    'formerlyMutual',
    'unknown',
    'unknown',
  ])
  await updateSnapshot('91', { ...data, at: 5, members: [] })
  await updateSnapshot('91', { ...data, at: 6, members: outgoing })
  expect(await labels()).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
  await updateSnapshot('91', null)
})

test('uses legacy mutual evidence only within the current membership period', () => {
  const data = snapshot()

  data.changes = [
    { id: '2', handle: 'old', kind: 'stoppedFollowing', at: 3 },
    { id: '5', handle: 'cat', kind: 'added', at: 3 },
    { id: '5', handle: 'cat', kind: 'stoppedFollowing', at: 1 },
  ]
  expect(
    getDirectoryRows(data, 'outgoing').map(item => item.followBackHistory),
  ).toEqual(['formerlyMutual', 'unknown'])
})

test('retains evidence of mutual follows even after the event log rotates', async () => {
  const data = { ...snapshot(), viewerId: '92' }

  await updateSnapshot('92', data)
  const members = Array.from({ length: 1001 }, (_, i) => ({
    id: String(100 + i),
    handle: `user${i}`,
    status: 'mutual' as const,
  }))

  await updateSnapshot('92', {
    ...data,
    at: 2,
    members: [...members, { id: '3', handle: 'alice', status: 'outgoing' }],
  })
  const saved = (await readSnapshots()).find(item => item.viewerId === '92')!

  expect(saved.changes?.some(item => item.id === '3')).toBe(false)
  expect(getDirectoryRows(saved, 'outgoing')[0]?.followBackHistory).toBe(
    'formerlyMutual',
  )
  await updateSnapshot('92', null)
})
