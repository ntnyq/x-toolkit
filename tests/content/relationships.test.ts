import { parseHTML } from 'linkedom'
import * as v from 'valibot'
import { expect, test, vi } from 'vitest'
import { ROOTS } from '~/features/relationships/constants/renderer'
import { MAX_AGE_MS } from '~/features/relationships/constants/sync'
import {
  readRelationships,
  saveRelationships,
} from '~/features/relationships/services/storage'
import {
  expireRelationship,
  mergeRelationship,
  parseRelationships,
  UpdateSchema,
} from '~/features/relationships/utils/model'
import { updateRelationshipIndex } from '~/features/relationships/utils/relationshipIndex'
import {
  createRelationshipRenderer,
  getBadge,
  readFollowButton,
} from '~/features/relationships/utils/renderer'
import type { Relationship } from '~/features/relationships/utils/model'

const storage = vi.hoisted(() => ({
  relationships: [] as unknown[],
}))

vi.mock('#imports', () => ({
  browser: {
    storage: {
      local: {
        get: async () => storage,
        set: async (value: typeof storage) => Object.assign(storage, value),
      },
    },
  },
}))

const at = Date.now() - 60_000
const user = {
  id: '123',
  handle: 'Alice',
  following: false,
  followedBy: true,
  followers: 12836,
  at,
}
const result = { id_str: user.id, screen_name: user.handle, following: false }

test('reads nested users once on search and list pages and excludes unrelated endpoints', () => {
  const payload = [
    {
      rest_id: user.id,
      core: { screen_name: user.handle },
      relationship_counts: { followers: user.followers },
      relationship_perspectives: { following: false, followed_by: true },
    },
  ]

  for (const query of [
    'HomeTimeline',
    'TweetDetail',
    'SearchTimeline',
    'Followers',
    'Following',
    'UserTweets',
    'UserByScreenName',
  ]) {
    expect(
      parseRelationships(
        `/graphql/id/${query}`,
        { data: [payload, payload] },
        at,
      ),
    ).toEqual([user])
  }

  expect(parseRelationships('/graphql/id/DmInbox', payload, at)).toEqual([])
})

test('ignores pending, failed, malformed and stale actions', () => {
  for (const fields of [
    { errors: [{}] },
    { error: 'failed' },
    { follow_request_sent: true },
    { id_str: 123 },
  ]) {
    expect(
      parseRelationships(
        '/friendships/create.json',
        { ...result, ...fields },
        at,
      ),
    ).toEqual([])
  }

  for (const fields of [
    { at: Date.now() + 10000 },
    { at: at - MAX_AGE_MS },
    { followers: -1 },
    { actionAt: at + 1 },
    { following: 'true' },
  ]) {
    expect(
      v.is(UpdateSchema, { viewerId: '1', items: [{ ...user, ...fields }] }),
    ).toBe(false)
  }
})

test('successful actions override echoed flags, retain reverse follows and resist reordered reads', () => {
  const [follow] = parseRelationships(
    '/friendships/create.json',
    result,
    at + 1,
  )
  const [unfollow] = parseRelationships(
    '/friendships/destroy.json',
    { ...result, following: true },
    at + 3,
  )
  const mutual = mergeRelationship(user, follow!)

  expect(getBadge(mutual)).toBe('mutual')
  expect(getBadge(mergeRelationship(mutual, { ...user, at: at + 2 }))).toBe(
    'mutual',
  )
  const incoming = mergeRelationship(mutual, unfollow!)

  expect(getBadge(mergeRelationship(incoming, follow!))).toBe('incoming')
  expect(incoming.followers).toBe(user.followers)
  expect(
    getBadge(
      mergeRelationship(incoming, {
        ...user,
        following: true,
        at: at + 40_000,
      }),
    ),
  ).toBe('mutual')
  expect(getBadge({ ...user, following: true, followedBy: false })).toBe(
    'outgoing',
  )
  expect(getBadge({ ...user, followedBy: false })).toBeUndefined()
  expect(getBadge({ ...user, followedBy: undefined })).toBeUndefined()
})

test('serializes concurrent tab updates, isolates viewers, skips self and expires old records', async () => {
  storage.relationships = [{ ...user, viewerId: '4', at: at - MAX_AGE_MS }]
  await Promise.all([
    saveRelationships({ viewerId: '1', items: [user] }),
    saveRelationships({ viewerId: '2', items: [{ ...user, following: true }] }),
    saveRelationships({ viewerId: user.id, items: [user] }),
  ])
  expect(readRelationships(storage.relationships)).toEqual([
    { ...user, viewerId: '1' },
    { ...user, following: true, viewerId: '2' },
  ])
})

test('a fresh count neither renews old directions nor prevents a newer partial correction', () => {
  const count = mergeRelationship(user, {
    id: user.id,
    handle: user.handle,
    followers: 9,
    at: at + 50_000,
  })

  expect(count.followingAt).toBe(at)
  expect(count.followedByAt).toBe(at)
  const corrected = mergeRelationship(count, {
    id: user.id,
    handle: user.handle,
    following: true,
    at: at + 15_000,
  })

  expect(corrected.followers).toBe(9)
  expect(corrected.following).toBe(true)
  expect(expireRelationship(corrected, at + MAX_AGE_MS)).toEqual({
    id: user.id,
    handle: user.handle,
    at: at + 50_000,
    following: true,
    followingAt: at + 15_000,
    followers: 9,
  })
  expect(
    expireRelationship(corrected, at + MAX_AGE_MS + 50_000),
  ).toBeUndefined()
})

test('fresh follows cannot renew expired counts or resurrect an expired reverse direction', () => {
  const stale = Date.now() - MAX_AGE_MS - 10
  const record = {
    ...user,
    viewerId: '1',
    followersAt: stale,
    followedByAt: stale,
  }

  expect(readRelationships([record], '2')).toEqual([])
  const [live] = readRelationships([record], '1')

  expect(live?.following).toBe(false)
  expect(live?.followers).toBeUndefined()
  expect(live?.followedBy).toBeUndefined()
  expect(getBadge(live!)).toBeUndefined()
})

test('batches normal writes and flushes all pending updates immediately for a native action', async () => {
  storage.relationships = []
  const first = saveRelationships({ viewerId: '1', items: [user] })
  const second = saveRelationships({
    viewerId: '1',
    items: [{ ...user, id: '987' }],
  })
  const action = saveRelationships({
    viewerId: '1',
    items: [
      {
        id: user.id,
        handle: user.handle,
        following: true,
        at: at + 100,
        actionAt: at + 100,
      },
    ],
  })

  expect(first).toBe(second)
  expect(first).toBe(action)
  await action
  const rows = readRelationships(storage.relationships)

  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({
    following: true,
    followedBy: true,
    followers: user.followers,
    followersAt: at,
  })
})

test('keeps quoted authors separate from outer posts and handles recycled hover cards', () => {
  const { window } = parseHTML(`<html><body>
 <article><div data-testid="Tweet-User-Avatar"></div><div data-testid="User-Name"><a href="/Alice">Alice</a></div>
 <div data-testid="quoteTweet"><div data-testid="UserAvatar-Container-Bob"></div><div data-testid="User-Name"><a href="/Bob">Bob</a></div></div></article>
 <div data-testid="HoverCard"><div data-testid="UserAvatar-Container-Alice"></div><button data-testid="123-follow"></button></div>
 </body></html>`)

  vi.stubGlobal('document', window.document)
  vi.stubGlobal('HTMLElement', window.HTMLElement)
  vi.stubGlobal('innerWidth', 800)
  vi.stubGlobal('getComputedStyle', () => ({
    backgroundColor: 'black',
  }))
  const renderer = createRelationshipRenderer()
  const authors = new Map([
    ['alice', user],
    ['bob', { ...user, id: '234', handle: 'Bob', following: true }],
  ])
  const settings = { relationshipBadges: true, followerCounts: false }

  for (const root of document.querySelectorAll(ROOTS)) {
    renderer.render(root, authors, settings)
  }

  expect(
    document.querySelectorAll('[data-xtk-relationship="incoming"]'),
  ).toHaveLength(2)
  expect(
    document.querySelectorAll(
      '[data-testid="quoteTweet"] [data-xtk-relationship="mutual"]',
    ),
  ).toHaveLength(1)
  const card = document.querySelector('[data-testid="HoverCard"]')!
  const button = card.querySelector('button')!

  expect(readFollowButton(button)).toEqual({ id: '123', following: false })
  button.dataset['testid'] = '987-unfollow'
  renderer.render(card, authors, settings)
  expect(card.querySelector('[data-xtk-relationship]')).toBeNull()
  button.setAttribute('aria-disabled', 'true')
  expect(readFollowButton(button)).toBeUndefined()
  renderer.prune(true)
  expect(document.querySelectorAll('[data-xtk-relationship]')).toHaveLength(0)
})

test('indexes redesigned post avatars and portal cards without legacy test IDs', () => {
  const { window } = parseHTML(`<html><body>
 <article><div class="x-middot-group"><div><a href="/Alice"><div class="x-avatar"></div></a></div><a href="/Alice/status/1">2h</a></div></article>
 <div data-base-ui-portal><div data-base-ui-focusable data-side="top"><div><a href="/Alice"><div class="x-avatar"></div></a></div><span><a href="/Alice">@Alice</a></span></div></div>
 </body></html>`)

  vi.stubGlobal('document', window.document)
  vi.stubGlobal('HTMLElement', window.HTMLElement)
  vi.stubGlobal('innerWidth', 800)
  vi.stubGlobal('getComputedStyle', () => ({
    backgroundColor: 'white',
  }))
  const renderer = createRelationshipRenderer()
  const authors = new Map([['alice', user]])
  const settings = { relationshipBadges: true, followerCounts: false }

  for (const root of document.querySelectorAll(ROOTS)) {
    renderer.render(root, authors, settings)
  }

  expect(renderer.rootsByHandle.get('alice')?.size).toBe(2)
  expect(document.querySelectorAll('[data-xtk-relationship]')).toHaveLength(2)
  expect(
    document.querySelectorAll('.x-avatar [data-xtk-relationship]'),
  ).toHaveLength(0)
  document.querySelector('article')?.remove()
  renderer.prune()
  expect(renderer.rootsByHandle.get('alice')?.size).toBe(1)
})

test('relationship indexes expire individual fields and schedule only surviving observations', () => {
  const first = 1000
  const later = first + 300
  const index = {
    account: '1',
    users: new Map<string, Relationship>(),
    byHandle: new Map<string, Relationship>(),
    hints: new Map<string, { following: boolean; at: number }>(),
  }
  const old = {
    id: '2',
    handle: 'First',
    at: first,
    following: true,
    followers: 8,
    followersAt: later,
  }
  const initial = updateRelationshipIndex(
    index,
    [old, { ...old, id: '1', handle: 'Self' }],
    later,
  )

  expect(initial.changed).toEqual(new Set(['first']))
  expect(initial.expires).toBe(first + MAX_AGE_MS)
  const partial = updateRelationshipIndex(index, [], initial.expires)

  expect(index.byHandle.get('first')?.following).toBeUndefined()
  expect(index.byHandle.get('first')?.followers).toBe(8)
  expect(partial.expires).toBe(later + MAX_AGE_MS)
  const expired = updateRelationshipIndex(index, [], partial.expires)

  expect(expired.changed).toEqual(new Set(['first']))
  expect(expired.expires).toBe(Infinity)
  expect(index.users.size).toBe(0)
})

test('renaming a relationship refreshes both handles and keeps local hints out of stored observations', () => {
  const index = {
    account: '1',
    users: new Map<string, Relationship>(),
    byHandle: new Map<string, Relationship>(),
    hints: new Map<string, { following: boolean; at: number }>(),
  }
  const user = { id: '2', handle: 'Before', at: 100, following: true }

  updateRelationshipIndex(index, [user], 100)
  index.hints.set('2', { following: false, at: 120 })
  const result = updateRelationshipIndex(
    index,
    [{ ...user, handle: 'After', at: 110 }],
    120,
  )

  expect(result.changed).toEqual(new Set(['before', 'after']))
  expect(index.byHandle.has('before')).toBe(false)
  expect(index.byHandle.get('after')?.following).toBe(false)
  expect(index.users.get('2')?.following).toBe(true)
  updateRelationshipIndex(index, [{ ...user, handle: 'After', at: 130 }], 130)
  expect(index.hints.size).toBe(0)
  expect(index.byHandle.get('after')?.following).toBe(true)
})
