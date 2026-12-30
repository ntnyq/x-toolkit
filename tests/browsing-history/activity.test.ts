import * as v from 'valibot'
import { afterEach, expect, test, vi } from 'vitest'
import { READING_DISPLAYS, TIMELINE_SCOPE } from '~/features/browsing/constants'
import {
  ActivitySchema,
  canResume,
  ReadingSchema,
} from '~/features/browsing/utils/model'
import {
  readActivityAccounts,
  updateActivity,
} from '~/features/browsing/utils/repository'
import {
  ACTIVITY_ACTIONS,
  MAINTENANCE_ACTIONS,
} from '~/schemas/browsing-history/activity'
import 'fake-indexeddb/auto'

afterEach(() => vi.useRealTimers())

test('defaults to opt-in reading on home and lists with an uninterrupted 1.5s dwell', () => {
  expect(v.parse(ReadingSchema, { days: 1, display: 'hide' })).toEqual({
    relationshipBadges: true,
    relationshipFilter: true,
    followerCounts: true,
    reader: false,
    layout: {
      theme: 'auto',
      font: 'system',
      size: 18,
      height: 1.8,
      width: 720,
      gap: 1,
      sidebarOpen: true,
      dividers: true,
      media: true,
      time: true,
      quotes: true,
      remember: true,
    },
    enabled: false,
    replies: false,
    filter: { rules: [], spaces: true, keepAuthor: true, allow: [] },
    duplicates: false,
    scope: TIMELINE_SCOPE,
    post: true,
    repost: true,
    text: false,
    video: false,
    photo: false,
    days: 30,
    dwell: 1.5,
    display: READING_DISPLAYS.badge,
    home: true,
    lists: true,
    profile: false,
    search: false,
    bookmarks: false,
    detail: false,
  })
})
test('rejects unbounded batches and non-finite progress', () => {
  const request = { type: 'visits-activity', viewerId: '123' }

  expect(
    v.is(ActivitySchema, {
      ...request,
      operation: {
        action: ACTIVITY_ACTIONS.mark,
        ids: Array.from({ length: 501 }, () => '12'),
      },
    }),
  ).toBe(false)
  expect(
    v.is(ActivitySchema, {
      ...request,
      operation: {
        action: ACTIVITY_ACTIONS.save,
        postId: '1',
        id: '2',
        time: 8,
        duration: Infinity,
        at: Date.now(),
      },
    }),
  ).toBe(false)
})
test('progress excludes short clips, the opening seconds and completed videos', () => {
  expect(canResume(5, 30)).toBe(true)
  expect(canResume(4.9, 30)).toBe(false)
  expect(canResume(10, 29)).toBe(false)
  expect(canResume(25.1, 30)).toBe(false)
  expect(canResume(190, 200)).toBe(false)
  expect(canResume(30, Infinity)).toBe(false)
})
test('serializes progress updates across tabs, keeps viewers isolated and clears completion', async () => {
  const at = Date.now()
  const save = {
    action: ACTIVITY_ACTIONS.save,
    postId: '1',
    id: '2',
    time: 40,
    duration: 100,
    at,
  } as const
  const resume = { action: ACTIVITY_ACTIONS.resume, id: '2' } as const

  await updateActivity('11', save)
  await updateActivity('11', { ...save, time: 12, at: at - 10 })
  expect(await updateActivity('11', resume)).toBe(40)
  expect(await updateActivity('12', resume)).toBeNull()
  await updateActivity('11', { ...save, time: 96 })
  expect(await updateActivity('11', resume)).toBeNull()
})
test('read removal, expiration and full cleanup preserve unrelated accounts and progress', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const ids = ['123', '456']
  const query = { action: ACTIVITY_ACTIONS.lookup, ids } as const

  await updateActivity('21', { action: ACTIVITY_ACTIONS.mark, ids })
  await updateActivity('22', { action: ACTIVITY_ACTIONS.mark, ids })
  await updateActivity('21', {
    action: ACTIVITY_ACTIONS.save,
    postId: '123',
    id: '123-1',
    time: 9,
    duration: 60,
    at: Date.now(),
  })
  expect(await readActivityAccounts('read')).toEqual(['21', '22'])
  await updateActivity('21', { action: ACTIVITY_ACTIONS.unmark, ids: ['123'] })
  expect(await updateActivity('21', query)).toEqual(['456'])
  await updateActivity('21', { action: ACTIVITY_ACTIONS.clearRead })
  expect(await updateActivity('21', query)).toEqual([])
  expect(await updateActivity('22', query)).toEqual(ids)
  vi.setSystemTime(Date.now() + 31 * 86400000)
  expect(await updateActivity('22', query)).toEqual([])
  expect(
    await updateActivity('21', {
      action: ACTIVITY_ACTIONS.resume,
      id: '123-1',
    }),
  ).toBe(9)
  vi.setSystemTime(Date.now() + 60 * 86400000)
  expect(
    await updateActivity('21', {
      action: ACTIVITY_ACTIONS.resume,
      id: '123-1',
    }),
  ).toBeNull()
})

test('validates reader bookmarks, isolates accounts and expires only after 90 days', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const save = {
    action: ACTIVITY_ACTIONS.bookmark,
    id: '123',
    branch: '456',
    ratio: 0.38,
  } as const
  const read = { action: ACTIVITY_ACTIONS.position, id: '123' } as const

  expect(
    v.is(ActivitySchema, {
      type: 'visits-activity',
      viewerId: '51',
      operation: { ...save, ratio: 1.1 },
    }),
  ).toBe(false)
  await updateActivity('51', save)
  await updateActivity('52', save)
  await updateActivity('51', { action: MAINTENANCE_ACTIONS.clearPositions })
  expect(await updateActivity('51', read)).toBeNull()
  vi.setSystemTime(Date.now() + 89 * 86400000)
  expect(await updateActivity('52', read)).toEqual({
    branch: '456',
    ratio: 0.38,
  })
  vi.setSystemTime(Date.now() + 2 * 86400000)
  expect(await updateActivity('52', read)).toBeNull()
})
