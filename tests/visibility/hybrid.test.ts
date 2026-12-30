import { expect, test, vi } from 'vitest'
import { REPLY_SORT_ORDER } from '~/features/visibility/constants/automatic'
import {
  LOCAL_WINDOW_MS,
  MAX_LOCAL_CHECKS,
} from '~/features/visibility/constants/checks'
import { queryVisibility } from '~/features/visibility/utils/api'
import { getReplyComparison } from '~/features/visibility/utils/checks'
import {
  createLocalCache,
  findLocalTarget,
  summarizeLocal,
} from '~/features/visibility/utils/local'
import { createPassiveObserver } from '~/features/visibility/utils/passive'
import { getParents } from '~/features/visibility/utils/profile'
import {
  captureReply,
  createRecovery,
  mergeScanRows,
  readRecovery,
  restoreSorts,
} from '~/features/visibility/utils/recovery'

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

test('restores only matching recent reports without retaining reply text or API data', () => {
  const previews = [
    {
      id: '120',
      source: 'spamSection' as const,
      author: 'Example',
      excerpt: 'private excerpt',
    },
  ]
  const check = { ...thread, recency: { ...thread.recency, previews } }
  const entry = { tabId: 1, at: 50, check }
  const data = {
    snapshot,
    windowId: 2,
    at: 100,
    runs: [{ ...entry, kind: thread.kind, target: thread.target }],
    rows: [entry],
    token,
  }
  const saved = createRecovery(data)

  expect(saved).not.toHaveProperty('token')
  expect(saved.rows?.[0]?.check).toMatchObject({
    recency: { previews: [{ id: '120', source: 'spamSection' }] },
  })
  expect(JSON.stringify(saved)).not.toContain('private excerpt')
  expect(previews[0]?.excerpt).toBe('private excerpt')
  expect(readRecovery(saved, 2, 101)?.snapshot).toEqual(snapshot)
  expect(readRecovery(saved, 3, 101)).toBeUndefined()
  expect(readRecovery(saved, 2, 99)).toBeUndefined()
  expect(readRecovery(saved, 2, 50 + LOCAL_WINDOW_MS)?.rows).toEqual([])
  expect(readRecovery(saved, 2, 100 + LOCAL_WINDOW_MS)).toBeUndefined()
  expect(readRecovery({ ...saved, runs: [{}] }, 2, 101)).toBeUndefined()
})

test('recovers unread pages and compares both sorts across a reload in the same tab', () => {
  const run = { tabId: 7, kind: thread.kind, target: thread.target }
  const report = createRecovery({ snapshot, windowId: 2, at: 1, runs: [run] })
  const relevance = {
    ids: ['120', '121'],
    complete: false,
    previews: [
      { id: '121', source: 'spamSection' as const, excerpt: 'private' },
    ],
  }
  const first = captureReply(report, {
    tabId: 7,
    at: 2,
    check: { ...thread, relevance, recency: undefined },
  })!
  const loaded = readRecovery(first, 2, 3)!

  expect(JSON.stringify(loaded)).not.toContain('private')
  expect(loaded.runs[0]?.check).toEqual(loaded.rows?.[0]?.check)
  const recent = { ...thread, relevance: undefined }
  const saved = captureReply(loaded, { tabId: 7, at: 4, check: recent })!
  const check = readRecovery(saved, 2, 5)?.rows?.[0]?.check

  expect(saved.rows).toHaveLength(1)
  const delayed = captureReply(saved, { tabId: 8, at: 3, check: recent })

  expect(delayed?.at).toBe(4)
  expect(delayed?.rows?.map(row => row.at)).toEqual([4, 3])
  expect(check).toEqual(saved.runs[0]?.check)
  expect(check?.kind === 'thread' && getReplyComparison(check)).toMatchObject({
    counts: { relevance: { spamSection: 1 } },
    coverage: { relevance: 1, recency: 0 },
  })
  expect(
    captureReply(loaded, { tabId: 8, at: 4, check: recent })?.rows?.[0]?.check,
  ).toEqual(recent)
  const switched = captureReply(loaded, {
    tabId: 7,
    at: 4,
    check: { ...recent, viewer: { ...viewer, viewerId: '12' } },
  })

  expect(switched?.rows?.[0]?.check).toMatchObject({
    viewer: { viewerId: '12' },
  })
  expect(switched?.rows?.[0]?.check).not.toHaveProperty('relevance.ids')
  expect(switched?.runs).toEqual(loaded.runs)
  expect(
    captureReply(loaded, {
      tabId: 7,
      at: 4,
      check: { ...thread, target: '99' },
    }),
  ).toBeUndefined()
  expect(
    captureReply(loaded, { tabId: 7, at: 4, check: search }),
  ).toBeUndefined()
})

test('keeps two account observations in one conversation tab separate across switches and expiry', () => {
  const first = { ...thread, relevance: { ids: ['120'], complete: false } }
  const second = {
    ...first,
    viewer: { viewerId: '15', handle: 'second' },
    recency: { ids: ['121'], complete: false },
  }
  const report = createRecovery({ snapshot, windowId: 2, at: 1, runs: [] })
  const one = captureReply(report, { at: 2, tabId: 7, check: first })!
  const two = captureReply(one, { at: 3, tabId: 7, check: second })!
  const again = captureReply(two, {
    at: 4,
    tabId: 7,
    check: { ...first, recency: undefined },
  })!
  const saved = readRecovery(again, 2, 5)!

  expect(saved.rows).toHaveLength(2)
  const rows = summarizeLocal(saved.rows!, samples)

  expect(rows[0]?.replies[0]?.viewers).toMatchObject({
    current: 'reader',
    previous: 'second',
    union: { shared: 1, loaded: 2, onlyPrevious: ['121'] },
  })
  expect(rows[1]?.replies[0]?.viewers).toBeUndefined()
  expect(readRecovery(again, 2, LOCAL_WINDOW_MS + 3)?.rows).toHaveLength(1)
})

test.each(REPLY_SORT_ORDER)(
  'keeps unread %s pages through reload until the new listing catches up',
  sort => {
    const diagnostics = {
      pagination: 'more' as const,
      expected: 5,
      nested: false,
      issues: [],
    }
    const saved = {
      ids: ['120', '121', '122'],
      complete: false,
      diagnostics,
      previews: [{ id: '122', source: 'spamSection' as const }],
    }
    const current = { ids: ['121', '120'], complete: false, diagnostics }
    const previous = { ...thread, [sort]: saved }
    const incoming = { ...thread, [sort]: current }
    const report = createRecovery({
      at: 1,
      windowId: 2,
      snapshot,
      runs: [{ kind: 'thread', tabId: 8, target: '50' }],
    })
    const first = captureReply(report, { tabId: 8, at: 2, check: previous })!
    const reconnected = captureReply(readRecovery(first, 2, 3)!, {
      tabId: 8,
      at: 4,
      check: incoming,
    })!

    expect(reconnected.rows?.[0]?.check).toMatchObject({ [sort]: saved })
    expect(reconnected.runs[0]?.check).toEqual(reconnected.rows?.[0]?.check)
    expect(
      captureReply(reconnected, { tabId: 8, at: 3, check: incoming }),
    ).toBeUndefined()

    for (const result of [
      { ...current, ids: ['121', '120', '123'] },
      { ...current, diagnostics: { ...diagnostics, expected: 4 } },
      {
        ...current,
        diagnostics: { ...diagnostics, pagination: 'end' as const },
      },
      {
        ...current,
        diagnostics: { ...diagnostics, issues: ['restricted' as const] },
      },
      { ...current, diagnostics: { ...diagnostics, scrolled: true } },
    ]) {
      expect(
        restoreSorts({ ...incoming, [sort]: result }, previous),
      ).toMatchObject({ [sort]: result })
    }

    expect(
      restoreSorts({ ...incoming, viewer: undefined }, previous),
    ).toMatchObject({ [sort]: current })
  },
)

test('a delayed local scan preserves matching and newly arrived thread pages without reviving older rows', () => {
  const live = { tabId: 7, at: 12, check: thread }
  const unread = {
    ...live,
    at: 14,
    check: { ...thread, relevance: { ids: ['122'], complete: false } },
  }
  const other = { ...unread, tabId: 8, at: 15 }

  expect(
    mergeScanRows([other, unread, { ...live, tabId: 9, at: 1 }], [live], 10),
  ).toEqual([other, unread])
  expect(mergeScanRows([unread], [{ ...live, at: 16 }], 10)).toEqual([
    { ...live, at: 16 },
  ])
})
