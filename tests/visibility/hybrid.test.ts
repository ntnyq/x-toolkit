import { expect, test, vi } from 'vitest'
import { queryVisibility } from '~/features/visibility/api'
import {
  createLocalCache,
  findLocalTarget,
  LOCAL_WINDOW_MS,
  MAX_LOCAL_CHECKS,
  summarizeLocal,
} from '~/features/visibility/local'
import { createPassiveObserver } from '~/features/visibility/passive'
import { getParents } from '~/features/visibility/profile'

const author = 'Example'
const viewer = { viewerId: '11', handle: 'reader' }
const samples = [{ id: '120', parent: '50' }, { id: '130' }]
const snapshot = { author, userId: '123', signals: { samples } }
const request = {
  type: 'read-local-visibility' as const,
  author,
  parents: ['50'],
}
const latest = { ids: ['130'], complete: false }
const search = {
  kind: 'search' as const,
  target: 'example',
  suggested: true,
  viewer,
  latest,
}
const thread = {
  kind: 'thread' as const,
  target: '50',
  viewer,
  relevance: { ids: [], complete: true },
  recency: { ids: ['120'], complete: true },
}
const token = 'test-visibility'
const suggestion = new URL(
  'https://x.com/i/api/1.1/search/typeahead.json?q=Example',
)
const user = { users: [{ screen_name: 'Example' }] }

test('ordinary browsing only uses matching suggestions, public Latest searches and direct conversations', () => {
  const observe = createPassiveObserver()

  expect(
    observe('https://x.com/home', suggestion, user, 1, viewer),
  ).toMatchObject({ kind: 'search', target: 'example', suggested: true })
  expect(
    findLocalTarget('https://x.com/messages', suggestion, user),
  ).toBeUndefined()
  expect(
    findLocalTarget('https://x.com/home', suggestion, { users: [] }),
  ).toBeUndefined()
  expect(
    findLocalTarget(
      'https://x.com/home',
      new URL('https://x.com/i/api/1.1/search/typeahead.json?q=exa'),
      user,
    ),
  ).toBeUndefined()
  const url = new URL('https://x.com/i/api/graphql/hash/SearchTimeline')

  url.searchParams.set(
    'variables',
    JSON.stringify({ rawQuery: 'from:Example', product: 'Latest' }),
  )
  const timeline = { instructions: [{ entries: [] }] }
  const data = { search_by_raw_query: { search_timeline: { timeline } } }

  expect(
    observe(
      'https://x.com/search?q=from%3AExample&f=live',
      url,
      { data },
      2,
      viewer,
    ),
  ).toMatchObject({ suggested: true, latest: { ids: [] } })
  expect(
    observe(
      'https://x.com/search?q=from%3Aother&f=live',
      url,
      { data },
      3,
      viewer,
    ),
  ).toBeUndefined()
  expect(
    observe('https://x.com/search?q=from%3AExample&f=live', url, { data }, 4, {
      viewerId: '88',
      handle: 'other',
    }),
  ).not.toHaveProperty('suggested')
})

test('only returns the requested targets for a matching observer within the age and size bounds', () => {
  const cache = createLocalCache()

  cache.save(search, 100)
  cache.save(thread, 101)
  expect(cache.read(request, '11', 102)).toHaveLength(2)
  expect(cache.read(request, '21', 102)).toEqual([])
  expect(
    cache.read({ ...request, parents: [], author: 'Else' }, '11', 102),
  ).toEqual([])
  expect(cache.read(request, '11', 100 + LOCAL_WINDOW_MS)).toEqual([
    { check: thread, at: 101 },
  ])

  for (let i = 0; i < MAX_LOCAL_CHECKS; i++) {
    cache.save({ ...search, target: `test${i}` }, 200)
  }

  expect(cache.read(request, '11', 201)).toEqual([])
})

test('groups local evidence by viewer and never combines partial sorts from different tabs', () => {
  const rows = summarizeLocal(
    [
      { check: search, tabId: 1, at: 1 },
      { check: thread, tabId: 2, at: 2 },
      { check: { ...search, viewer: undefined }, tabId: 3, at: 3 },
    ],
    samples,
  )

  expect(rows).toHaveLength(2)
  expect(rows[1]).toMatchObject({
    viewer: 'reader',
    hits: 1,
    total: 2,
    suggested: true,
    replies: [{ id: '120', status: 'checks.latestOnly', comparable: true }],
  })
  const split = summarizeLocal(
    [
      { check: { ...thread, relevance: undefined }, tabId: 1, at: 2 },
      { check: { ...thread, recency: undefined }, tabId: 2, at: 1 },
    ],
    samples,
  )

  expect(split[0]?.replies[0]).toMatchObject({
    comparable: false,
    status: 'checks.foundLatest',
  })
})

test('sends bounded API requests directly to X and returns only matching IDs', async () => {
  const post = {
    id: '120',
    author_id: '123',
    text: 'discard',
    referenced_tweets: [{ type: 'replied_to', id: '50' }],
  }
  const fetcher = vi.fn(async (_url: URL, _init: RequestInit) =>
    Response.json({
      data: [post],
      meta: { result_count: 1, next_token: 'unused' },
    }),
  )

  vi.stubGlobal('fetch', fetcher)
  const results = await queryVisibility(
    snapshot,
    token,
    new AbortController().signal,
  )

  expect(results).toEqual(
    [false, true].map(replies => ({
      replies,
      count: 1,
      hits: ['120'],
      more: true,
    })),
  )
  expect(fetcher).toHaveBeenCalledTimes(2)

  for (const [url, init] of fetcher.mock.calls) {
    expect(url.origin + url.pathname).toBe(
      'https://api.x.com/2/tweets/search/recent',
    )
    expect(url.searchParams.get('max_results')).toBe('20')
    expect(url.href).not.toContain(token)
    expect(init).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    })
  }

  expect(fetcher.mock.calls[1]?.[0].searchParams.get('query')).toContain(
    'in_reply_to_tweet_id:50',
  )
  expect(
    getParents(
      Array.from({ length: 10 }, (_, i) => ({
        id: String(i),
        parent: String(i),
      })),
    ),
  ).toHaveLength(5)
})

test('does not query protected profiles, invalid tokens or cancelled requests', async () => {
  const fetcher = vi.fn()

  vi.stubGlobal('fetch', fetcher)
  const controller = new AbortController()

  await expect(
    queryVisibility(
      { ...snapshot, signals: { samples, protected: true } },
      token,
      controller.signal,
    ),
  ).rejects.toThrow()
  await expect(
    queryVisibility(snapshot, 'bad', controller.signal),
  ).rejects.toThrow()
  controller.abort()
  await queryVisibility(snapshot, token, controller.signal)
  expect(fetcher).not.toHaveBeenCalled()
})

test('API stops on partial errors, invalid authors and rate limits without retrying', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        meta: { result_count: 1 },
        data: [{ id: '120', author_id: '999' }],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ meta: { result_count: 0 }, errors: [{}] }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 429 }))

  vi.stubGlobal('fetch', fetcher)

  for (const error of ['hybrid.error', 'hybrid.error', 'hybrid.rate']) {
    expect(
      await queryVisibility(snapshot, token, new AbortController().signal),
    ).toEqual([{ replies: false, error }])
  }

  expect(fetcher).toHaveBeenCalledTimes(3)
})

test('summarizes ranks observed in both partial sorts without requiring a terminal page', () => {
  const check = {
    ...thread,
    relevance: { ids: ['120', '121'], complete: false },
    recency: { ids: ['121', '120'], complete: false },
  }
  const [row] = summarizeLocal([{ check, tabId: 2, at: 2 }], samples)

  expect(row).toMatchObject({
    comparableReplies: 1,
    visibleReplies: 1,
    replies: [
      {
        status: 'checks.visible',
        positions: { relevant: 1, recent: 2, label: 'checks.loadedPosition' },
      },
    ],
  })
})
