import * as v from 'valibot'
import { expect, test, vi } from 'vitest'
import { MEDIA_KINDS } from '~/constants/media'
import {
  createDownloadLink,
  resolveLinkedTask,
  summarizeDownloads,
} from '~/features/browsing-history/utils/downloadLinks'
import {
  findViewer,
  getSource,
  readViewer,
} from '~/features/browsing-history/utils/viewer'
import {
  getPlaybackDelta,
  isVisible,
} from '~/features/browsing-history/utils/visibility'
import { HistoryRequestSchema } from '~/schemas/browsing-history/messages'
import type { DownloadRecord } from '~/features/downloads/types'

test('requires half the smaller height, and excludes hidden, offscreen or zero-area posts', () => {
  const rect = {
    top: 400,
    bottom: 600,
    height: 200,
    width: 200,
    left: 0,
    right: 200,
    x: 0,
    y: 400,
    toJSON: () => ({}),
  }

  expect(isVisible(rect, 500, 500)).toBe(true)
  expect(isVisible(rect, 499, 500)).toBe(false)
  expect(
    isVisible({ ...rect, height: 2000, top: 250, bottom: 2250 }, 500, 500),
  ).toBe(true)
  expect(isVisible({ ...rect, width: 0 }, 500, 500, true)).toBe(false)
  expect(isVisible({ ...rect, left: 550 }, 500, 500, true)).toBe(false)
  expect(isVisible(rect, 401, 500, true)).toBe(true)
  expect(getPlaybackDelta(10, 200, 1)).toBe(0)
  expect(getPlaybackDelta(0, 500, 1)).toBe(0)
  expect(getPlaybackDelta(1, 500, 2)).toBe(0.5)
})
test('viewer requires a stable numeric identity matching the current navigation and excludes private routes', () => {
  const identity = findViewer({
    session: { user_id: '10' },
    entities: { users: { entities: { 10: { screen_name: 'Alice' } } } },
  })

  expect(identity).toEqual({ viewerId: '10', handle: 'Alice' })
  const navigation = {
    dataset: {},
    querySelector: () => null,
    getAttribute: () => '/alice',
  }

  vi.stubGlobal('document', { querySelector: () => navigation })
  expect(readViewer()).toBeUndefined()
  expect(readViewer(identity)?.viewerId).toBe('10')
  navigation.getAttribute = () => '/bob'
  expect(readViewer(identity)).toBeUndefined()

  for (const path of [
    '/i/chat',
    '/%6dessages/123',
    '/i%2fchat',
    '/%FF',
    '/messages/1',
    '/i/messages',
    '/settings/profile',
    '/dm',
  ]) {
    expect(getSource(`https://x.com${path}`)).toBeUndefined()
  }

  expect(getSource('https://example.com/home')).toBeUndefined()
})
test('rejects extra fields, long excerpts, invalid IDs and untrusted media URLs', () => {
  const event = {
    viewerId: '99',
    revision: 1,
    postId: '100',
    media: [],
    source: 'home',
    at: 1,
    center: true,
    action: 'view',
  }
  const valid = (data: unknown) =>
    v.is(HistoryRequestSchema, { type: 'visits-record', event: data })

  expect(valid(event)).toBe(true)
  expect(valid({ ...event, excerpt: '🍎'.repeat(280) })).toBe(true)

  for (const patch of [
    { url: 'https://x.com' },
    { excerpt: 'x'.repeat(281) },
    { postId: '1?x' },
    { media: [{ kind: MEDIA_KINDS.photo, url: 'https://x.com' }] },
  ]) {
    expect(valid({ ...event, ...patch })).toBe(false)
  }
})
test('native ID reassignment retains a verified queue link while collisions and changed positions do not count', () => {
  const record: DownloadRecord = {
    id: -3,
    queueId: -3,
    startedAt: 10,
    filename: 'test.mp4',
    state: 'queued',
    request: {
      type: 'download-video',
      postId: '10',
      mediaIndex: 1,
      mediaId: '13_123',
      kind: MEDIA_KINDS.video,
      url: 'https://video.twimg.com/video.mp4',
    },
  }
  const link = createDownloadLink(record, '2')

  expect.assert(link)
  const task = resolveLinkedTask(link, { ...record, id: 43, state: 'complete' })

  expect.assert(task)
  expect(task.id).toBe(43)
  expect(resolveLinkedTask(link, { ...record, startedAt: 11 })).toBeUndefined()
  expect(
    summarizeDownloads(
      { postId: '10', media: [{ kind: MEDIA_KINDS.video, id: '123' }] },
      [task],
    ).finished,
  ).toBe(true)
  expect(
    summarizeDownloads(
      { postId: '10', media: [{ kind: MEDIA_KINDS.video, id: '321' }] },
      [task],
    ).reliable,
  ).toBe(false)
})

test('matches a nested screen name to the session ID without using the visited profile', () => {
  const session = { user_id: '10' }
  const entities = {
    users: {
      entities: {
        10: { core: { screen_name: 'Reader' } },
        11: { screen_name: 'Visited' },
      },
    },
  }

  expect(findViewer({ session, entities })).toEqual({
    viewerId: '10',
    handle: 'Reader',
  })
  expect(findViewer({ session: { user_id: '12' }, entities })).toBeUndefined()
})

test('confirms the signed-in navigation when the account switcher is collapsed', () => {
  const identity = { viewerId: '10', handle: 'Reader' }
  const profile = { dataset: {}, getAttribute: () => '/reader' }

  vi.stubGlobal('document', {
    querySelector(selector: string) {
      return selector.includes('AppTabBar_Profile_Link') ? profile : null
    },
  })
  expect(readViewer(identity)).toEqual({ viewerId: '10', handle: 'reader' })
  expect(readViewer()).toBeUndefined()
  expect(readViewer({ ...identity, handle: 'other' })).toBeUndefined()
})

test('rejects conflicting IDs and handles while the account switcher is updating', () => {
  const identity = { viewerId: '10', handle: 'reader' }
  const avatar = { dataset: { testid: 'UserAvatar-Container-Reader' } }
  const switcher = { dataset: { userId: '10' }, querySelector: () => avatar }
  const profile = {
    dataset: { userId: '11' },
    getAttribute: () => '/reader?lang=en',
  }

  vi.stubGlobal('document', {
    querySelector(selector: string) {
      return selector.includes('AppTabBar_Profile_Link') ? profile : switcher
    },
  })
  expect(readViewer(identity)).toBeUndefined()
  profile.dataset.userId = '10'
  expect(readViewer(identity)).toEqual(identity)
  avatar.dataset.testid = 'UserAvatar-Container-other'
  expect(readViewer(identity)).toBeUndefined()

  vi.stubGlobal('document', {
    querySelector(selector: string) {
      return selector.includes('SideNav_AccountSwitcher_Button')
        ? switcher
        : null
    },
  })
  expect(readViewer(identity)).toBeUndefined()
  avatar.dataset.testid = 'UserAvatar-Container-reader'
  expect(readViewer(identity)).toEqual(identity)
  expect(readViewer()).toBeUndefined()
})

test('confirms the viewer against the primary profile link without test IDs', () => {
  const identity = { viewerId: '10', handle: 'Reader' }
  const profile = { dataset: {}, getAttribute: () => '/reader' }

  vi.stubGlobal('document', {
    querySelector(selector: string) {
      return selector.includes('nav')
        && selector.includes(':has(a[href="/home"])')
        && !selector.includes('header')
        && selector.includes('a[href="/Reader" i]')
        ? profile
        : null
    },
  })
  expect(readViewer(identity)).toEqual({ viewerId: '10', handle: 'reader' })
  expect(readViewer()).toBeUndefined()
  expect(readViewer({ ...identity, handle: 'other' })).toBeUndefined()
})
