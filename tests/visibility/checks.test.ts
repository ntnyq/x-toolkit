import * as v from 'valibot'
import { expect, test } from 'vitest'
import { REPLY_SORTS } from '~/features/visibility/constants/automatic'
import {
  CheckSchema,
  compareChecks,
  getCheck,
  getReplyComparison,
  getReplyCoverage,
  getReplyPositions,
  getReplyStatus,
  getSearchNote,
  getViewerComparison,
} from '~/features/visibility/utils/checks'
import { createCheckObserver } from '~/features/visibility/utils/observe'
import { mergeSignals, readSample } from '~/features/visibility/utils/profile'
import { filterViewerReplies } from '~/features/visibility/utils/rankFilters'

function request(
  variables: Record<string, unknown>,
  operation = 'TweetDetail',
) {
  const url = new URL(`https://x.com/i/api/graphql/hash/${operation}`)

  url.searchParams.set('variables', JSON.stringify(variables))

  return url
}

function item(id: string, parent?: string) {
  return {
    itemContent: {
      tweet_results: {
        result: {
          rest_id: id,
          legacy: { in_reply_to_status_id_str: parent },
          core: {
            user_results: { result: { core: { screen_name: 'Example' } } },
          },
        },
      },
    },
  }
}

const root = { entryId: 'tweet-50', content: item('50') }
const replies = {
  entryId: 'conversationthread-60',
  content: { items: [{ item: item('60', '50') }, { item: item('61', '60') }] },
}
const bottom = {
  entryId: 'cursor-bottom',
  content: { cursorType: 'Bottom', value: 'next' },
}

function thread(entries: unknown[], end = true) {
  return {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          { type: 'TimelineAddEntries', entries },
          ...(end
            ? [{ type: 'TimelineTerminateTimeline', direction: 'Bottom' }]
            : []),
        ],
      },
    },
  }
}

const relevance = request({ focalTweetId: '50', rankingMode: 'Relevance' })
const latest = request({ focalTweetId: '50', rankingMode: 'Recency' })
const account = { viewerId: '1', handle: 'observer' }
const other = { viewerId: '2', handle: 'other' }

test('only opts into a marked profile search or parent conversation', () => {
  const path = 'https://x.com/search?q=from%3AExample&f=live'

  expect(getCheck(path)).toBeUndefined()
  expect(getCheck(`${path}#xtk-visibility`)).toEqual({
    kind: 'search',
    target: 'example',
  })
  expect(getCheck('https://x.com/i/status/50#xtk-visibility')).toEqual({
    kind: 'thread',
    target: '50',
  })
  expect(
    getCheck('https://example.org/i/status/50#xtk-visibility'),
  ).toBeUndefined()
  expect(getCheck('https://x.com/messages/50#xtk-visibility')).toBeUndefined()
  expect(
    v.is(CheckSchema, {
      kind: 'thread',
      target: '50',
      relevance: { ids: ['bad'], complete: true },
    }),
  ).toBe(false)
})

test('matches exact typeahead and Latest query, preserving hits across pages and excluding unrelated results', () => {
  const observe = createCheckObserver({ kind: 'search', target: 'example' })
  const url = new URL('https://x.com/i/api/1.1/search/typeahead.json?q=ex')
  const users = [{ screen_name: 'EXAMPLE' }]

  expect(observe(url, { users }, 1)).toBeUndefined()
  url.searchParams.set('q', '@Example')
  expect(observe(url, { users }, 2)).toMatchObject({ suggested: true })
  expect(observe(url, { users: [] }, 1)).toBeUndefined()
  const rawQuery = 'from:Example'
  const payload = {
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [
              {
                entries: [
                  root,
                  bottom,
                  { entryId: 'promoted-tweet-60', content: item('60') },
                ],
              },
            ],
          },
        },
      },
    },
  }

  expect(
    observe(
      request({ rawQuery, product: 'Top' }, 'SearchTimeline'),
      payload,
      3,
    ),
  ).toBeUndefined()
  expect(
    observe(
      request(
        { rawQuery: 'from:someone', product: 'Latest' },
        'SearchTimeline',
      ),
      payload,
      4,
    ),
  ).toBeUndefined()
  expect(
    observe(
      request({ rawQuery, product: 'Latest' }, 'SearchTimeline'),
      payload,
      5,
    ),
  ).toMatchObject({ suggested: true, latest: { ids: ['50'], complete: false } })
  expect(
    observe(
      request(
        { rawQuery, product: 'Latest', cursor: 'next' },
        'SearchTimeline',
      ),
      payload,
      6,
    ),
  ).toMatchObject({ latest: { ids: ['50'] } })
  expect(observe(url, { users: [] }, 7, other)).toEqual({
    kind: 'search',
    target: 'example',
    viewer: other,
    suggested: false,
  })
})
test('retains parent IDs across sparse observations and compares direct replies only', () => {
  const sample = readSample('60', {
    tweet: { legacy: { in_reply_to_status_id_str: '50' } },
  })

  expect(
    mergeSignals({ samples: [sample] }, { samples: [{ id: '60' }] }).samples[0]
      ?.parent,
  ).toBe('50')
  const observe = createCheckObserver({ kind: 'thread', target: '50' })

  expect(
    observe(request({ focalTweetId: '42' }), thread([root]), 1),
  ).toBeUndefined()
  expect(
    observe(
      request({ focalTweetId: '50', rankingMode: 'Likes' }),
      thread([root]),
      2,
    ),
  ).toBeUndefined()
  observe(relevance, thread([root]), 3, account)
  const result = observe(latest, thread([root, replies]), 4, account)

  expect.assert(result?.kind === 'thread')
  expect(result.recency?.ids).toEqual(['60'])
  expect(getReplyStatus(result, '60')).toBe('checks.latestOnly')
  expect(getReplyStatus(result, '62')).toBe('checks.absent')
  const switched = observe(relevance, thread([root, replies]), 5, other)

  expect(switched).not.toHaveProperty(REPLY_SORTS.recency)
  expect(observe(latest, thread([root]), 4, account)).toBeUndefined()
})
test('incomplete cursor chains and restricted threads never imply missing replies', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })

  observe(relevance, thread([root, bottom], false), 1)
  const result = observe(latest, thread([root, replies]), 2)

  expect.assert(result?.kind === 'thread')
  expect(getReplyStatus(result, '60')).toBe('checks.foundLatest')
  expect(getReplyStatus(result, '62')).toBe('checks.partial')
  const missing = observe(
    request({ focalTweetId: '50', cursor: 'skipped' }),
    thread([]),
    3,
  )

  expect(missing).toMatchObject({ relevance: { complete: false } })
  const restricted = structuredClone(root)

  Object.assign(restricted.content.itemContent.tweet_results.result, {
    conversation_control: { policy: 'ByInvitation' },
  })
  expect(observe(relevance, thread([restricted]), 4)).toMatchObject({
    relevance: { complete: false },
  })
  observe(relevance, thread([root, bottom], false), 5)
  expect(
    observe(
      request({ focalTweetId: '50', cursor: 'next' }),
      thread([replies]),
      6,
    ),
  ).toMatchObject({ relevance: { ids: ['60'], complete: true } })
})
test('reports rank differences only with two complete sorts', () => {
  const check = {
    kind: 'thread' as const,
    target: '50',
    relevance: { ids: ['61', '60'], complete: true },
    recency: { ids: ['60', '61'], complete: true },
  }

  expect(getReplyStatus(check, '60')).toBe('checks.lower')
  check.recency.complete = false
  expect(getReplyStatus(check, '60')).toBe('checks.visible')
})

test('compares only shared measures for distinct known accounts and the same target', () => {
  const search = {
    kind: 'search' as const,
    target: 'example',
    viewer: account,
    latest: { ids: ['1', '2'], complete: false },
    suggested: true,
  }
  const next = {
    ...search,
    viewer: other,
    suggested: false,
    latest: { ids: ['2', '3'], complete: false },
  }

  expect(compareChecks(search, next, ['1', '2'])).toBe(2)
  expect(
    compareChecks(search, { ...next, viewer: account }, ['1']),
  ).toBeUndefined()
  expect(
    compareChecks(search, { ...next, viewer: undefined }, ['1']),
  ).toBeUndefined()
  expect(
    compareChecks(search, { ...next, target: 'else' }, ['1']),
  ).toBeUndefined()
  const observation = {
    kind: 'thread' as const,
    target: '50',
    viewer: account,
    relevance: { ids: ['60', '61'], complete: true },
  }

  expect(
    compareChecks(
      observation,
      {
        ...observation,
        viewer: other,
        relevance: { ids: ['61', '60'], complete: true },
      },
      ['60'],
    ),
  ).toBe(1)
})

test('a streamed reply confirms presence without assuming a sort', () => {
  const initial = { ids: ['60'], complete: false }
  const result = { kind: 'thread' as const, target: '50', initial }

  expect(getReplyStatus(result, '60')).toBe('checks.initial')
  expect(getReplyStatus(result, '61')).toBe('checks.partial')
})

test('separates matching every sample from reaching the end of Latest', () => {
  expect(getSearchNote(4, 5, false)).toBe('checks.searchMore')
  expect(getSearchNote(5, 5, false)).toBe('checks.searchOpen')
  expect(getSearchNote(0, 0, false)).toBe('checks.searchMore')
  expect(getSearchNote(4, 5, true)).toBe('checks.end')
  expect(getSearchNote(5, 5, true)).toBe('checks.end')
})

test('counts unique direct replies despite a trailing cursor without claiming absence', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })
  const parent = structuredClone(root)

  Object.assign(parent.content.itemContent.tweet_results.result.legacy, {
    reply_count: 2,
  })
  const second = { entryId: 'tweet-62', content: item('62', '50') }

  const collapsed = {
    ...replies,
    content: {
      items: [
        ...replies.content.items,
        { item: { itemContent: { cursorType: 'ShowMore' } } },
      ],
    },
  }

  observe(
    relevance,
    thread([parent, collapsed, replies, second, bottom], false),
    1,
  )
  const result = v.parse(
    CheckSchema,
    observe(latest, thread([parent, second, replies, bottom], false), 2),
  )

  expect.assert(result.kind === 'thread')
  expect(result.relevance).toMatchObject({
    ids: ['60', '62'],
    complete: false,
    countMatched: true,
    diagnostics: { expected: 2, nested: true, pagination: 'more', issues: [] },
  })
  expect(getReplyPositions(result, '60')).toEqual({
    relevant: 1,
    recent: 2,
    label: 'checks.position',
  })
  expect(getReplyStatus(result, '70')).toBe('checks.partial')
  expect(getReplyStatus(result, '62')).toBe('checks.visible')
  const next = observe(
    request({ focalTweetId: '50', cursor: 'next' }),
    thread([{ entryId: 'tweet-63', content: item('63', '50') }]),
    3,
  )

  expect.assert(next?.kind === 'thread')
  expect(next.relevance).toMatchObject({
    ids: ['60', '62', '63'],
    complete: false,
    diagnostics: { expected: 2, nested: true, pagination: 'end', issues: [] },
  })
  expect(getReplyPositions(next, '60')?.label).toBe('checks.loadedPosition')
})

test('keeps partial ranks when reported counts disagree or reply IDs change', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })
  const parent = structuredClone(root)

  Object.assign(parent.content.itemContent.tweet_results.result.legacy, {
    reply_count: 2,
  })
  const page = observe(relevance, thread([parent, replies]), 1)

  expect(page).toMatchObject({ relevance: { complete: false } })
  const result = observe(latest, thread([parent, replies, bottom], false), 2)

  expect.assert(result?.kind === 'thread')
  expect(getReplyPositions(result, '60')?.label).toBe('checks.loadedPosition')
  expect(
    getReplyPositions(
      {
        ...result,
        relevance: { ids: ['60', '61'], complete: true },
        recency: { ids: ['62', '60'], complete: true },
      },
      '60',
    )?.label,
  ).toBe('checks.loadedPosition')
  expect(getReplyPositions(result, '61')).toBeUndefined()
})

test('diagnoses exclusive direct replies and keeps gaps until a new first page', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })

  observe(relevance, thread([root, replies, bottom], false), 1)
  const result = observe(
    latest,
    thread([root, { entryId: 'tweet-62', content: item('62', '50') }]),
    2,
  )

  expect.assert(result?.kind === 'thread')
  expect(getReplyCoverage(result)).toEqual({
    scrolledDifferent: false,
    exclusive: {
      relevance: [{ id: '60', rank: 1 }],
      recency: [{ id: '62', rank: 1 }],
    },
    relevance: 1,
    recency: 1,
    covered: false,
  })
  const skipped = request({ focalTweetId: '50', cursor: 'skipped' })

  observe(skipped, thread([bottom], false), 3)
  const continued = observe(
    request({ focalTweetId: '50', cursor: 'next' }),
    thread([]),
    4,
  )

  expect(continued).toMatchObject({
    relevance: { diagnostics: { issues: ['gap'], pagination: 'end' } },
  })
  expect(JSON.stringify(continued)).not.toContain('skipped')
  expect(observe(relevance, thread([root], false), 5)).toMatchObject({
    relevance: { diagnostics: { issues: [], pagination: 'unknown' } },
  })
})

test('distinguishes navigation and expanded replies from unreadable posts and pagination gaps', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })
  const top = {
    entryId: 'cursor-top',
    content: { cursorType: 'Top', value: 'top' },
  }
  const branch = {
    entryId: 'cursor-show',
    content: { cursorType: 'ShowMoreThreads', value: 'branch-token' },
  }

  expect(
    observe(relevance, thread([root, top, branch], false), 1),
  ).toMatchObject({ relevance: { diagnostics: { issues: ['otherCursor'] } } })
  const result = observe(
    request({ focalTweetId: '50', cursor: 'branch-token' }),
    thread([replies]),
    2,
  )

  expect(result).toMatchObject({
    relevance: {
      complete: false,
      ids: ['60'],
      diagnostics: { issues: ['otherCursor', 'branch'] },
    },
  })
  expect(JSON.stringify(result)).not.toContain('branch-token')
})

test('keeps original ranks of exclusive replies and suppresses comparisons until both sorts load', () => {
  const check = {
    kind: 'thread' as const,
    target: '50',
    relevance: { ids: ['60', '61', '62', '63'], complete: false },
  }

  expect(getReplyCoverage(check)).toBeUndefined()
  const compare = (ids: string[]) =>
    getReplyCoverage({ ...check, recency: { ids, complete: false } })?.exclusive

  expect(compare(['62', '64', '60'])).toEqual({
    relevance: [
      { id: '61', rank: 2 },
      { id: '63', rank: 4 },
    ],
    recency: [{ id: '64', rank: 2 }],
  })
  expect(compare(['63', '62', '61', '60'])).toEqual({
    relevance: [],
    recency: [],
  })
  expect(compare(['60', '61', '62'])).toEqual({
    relevance: [{ id: '63', rank: 4 }],
    recency: [],
  })
})

test('attributes only new direct replies from a confirmed expansion and bounds their previews', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })
  const cursor = {
    entryId: 'cursor-show',
    content: { cursorType: 'ShowMoreThreads', value: 'fold' },
  }
  const reply = item('62', '50')

  Object.assign(reply.itemContent.tweet_results.result.legacy, {
    full_text: '  hello\n  world  ',
  })
  const extra = { entryId: 'tweet-62', content: reply }

  observe(relevance, thread([root, replies, cursor], false), 1)
  const page = request({ focalTweetId: '50', cursor: 'fold' })
  const check = v.parse(
    CheckSchema,
    observe(page, thread([replies, extra, bottom]), 2, undefined, 1),
  )

  expect.assert(check.kind === 'thread')
  expect(check.relevance?.previews).toEqual([
    { id: '60', author: 'Example', source: 'mainList' },
    {
      id: '62',
      author: 'Example',
      source: 'spamSection',
      excerpt: 'hello world',
    },
  ])
  const long = item('63', '50')

  Object.assign(long.itemContent.tweet_results.result, {
    note_tweet: { note_tweet_results: { result: { text: '🙂'.repeat(121) } } },
  })
  const next = observe(
    request({ focalTweetId: '50', cursor: 'next' }),
    thread([{ entryId: 'tweet-63', content: long }]),
    3,
  )

  expect(next).toMatchObject({
    relevance: {
      previews: expect.arrayContaining([
        {
          id: '63',
          author: 'Example',
          source: 'spamSection',
          excerpt: `${'🙂'.repeat(120)}…`,
        },
      ]),
    },
  })
  observe(relevance, thread([root, cursor]), 4)
  expect(observe(page, thread([extra]), 5, undefined, 1)).toMatchObject({
    relevance: { previews: [{ id: '62', source: 'unknownSource' }] },
  })
  expect(observe(latest, thread([root, extra]), 6)).toMatchObject({
    recency: { previews: [{ id: '62', source: 'mainList' }] },
  })
})

test('compares each filtered list independently while retaining unknown and missing sources', () => {
  const check = {
    kind: 'thread' as const,
    target: '50',
    relevance: {
      ids: ['1', '2', '2', '3', '4', '5'],
      complete: false,
      previews: [
        { id: '1', source: 'mainList' as const },
        { id: '2', source: 'spamSection' as const },
        { id: '3', source: 'unknownSource' as const },
        { id: '4', source: 'mainList' as const },
      ],
    },
  }

  expect(getReplyComparison(check)).toBeUndefined()
  expect(
    getReplyComparison({
      ...check,
      recency: {
        ids: ['1', '5', '6'],
        complete: false,
        previews: [
          { id: '1', source: 'spamSection' },
          { id: '6', source: 'mainList' },
        ],
      },
    }),
  ).toMatchObject({
    counts: {
      relevance: { mainList: 1, spamSection: 1, unknownSource: 1 },
      recency: { mainList: 1, spamSection: 0, unknownSource: 0 },
    },
    filtered: { shared: 1, relevance: 3, recency: 1 },
  })
})
test('matching or empty filtered lists never upgrade the original ranking', () => {
  const check = {
    kind: 'thread' as const,
    target: '50',
    relevance: {
      ids: ['1', '2'],
      complete: true,
      previews: [{ id: '2', source: 'spamSection' as const }],
    },
    recency: { ids: ['1'], complete: true },
  }

  expect(getReplyComparison(check)).toMatchObject({
    coverage: { covered: false },
    filtered: { shared: 1, relevance: 0, recency: 0 },
  })
  expect(getReplyPositions(check, '1')?.label).toBe('checks.loadedPosition')
  expect(
    getReplyComparison({
      ...check,
      relevance: { ...check.relevance, ids: ['2'] },
      recency: { ids: [], complete: false },
    })?.filtered,
  ).toEqual({ shared: 0, relevance: 0, recency: 0 })
})

test('joins streamed Relay replies to null-mode pagination and trusted spam expansion', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })

  function relay(id: string, parent?: string) {
    return {
      entry_id: `tweet-${id}`,
      content: {
        itemContent: {
          tweet_results: {
            result: {
              rest_id: id,
              counts: { reply_count: 3 },
              reply_to_results: { rest_id: parent },
            },
          },
        },
      },
    }
  }

  const first = relay('60', '50')

  expect(
    readSample('60', first.content.itemContent.tweet_results.result).parent,
  ).toBe('50')
  expect(
    observe(
      REPLY_SORTS.relevance,
      thread(
        [
          relay('50'),
          first,
          relay('61', '60'),
          {
            entry_id: 'cursor-bottom',
            content: { cursor_type: 'Bottom', value: 'next' },
          },
        ],
        false,
      ),
      0,
    ),
  ).toMatchObject({
    relevance: {
      ids: ['60'],
      diagnostics: { expected: 3, pagination: 'more' },
    },
  })
  const page = (cursor: string) =>
    request({ focalTweetId: '50', rankingMode: null, cursor })

  observe(
    page('next'),
    thread(
      [
        relay('62', '50'),
        {
          entry_id: 'cursor-showmorethreads',
          content: { cursor_type: 'ShowMoreThreads', value: 'spam' },
        },
      ],
      false,
    ),
    1,
  )
  expect(
    observe(page('spam'), thread([relay('63', '50')]), 2, undefined, 1),
  ).toMatchObject({
    relevance: {
      ids: ['60', '62', '63'],
      previews: [
        { source: 'mainList' },
        { source: 'mainList' },
        { source: 'spamSection' },
      ],
    },
  })
})

test('keeps the direct cursor across nested expansions and reports the terminal cursor', () => {
  const observe = createCheckObserver({ kind: 'thread', target: '50' })
  const parent = item('50')
  const first = {
    ...root,
    content: {
      itemContent: {
        tweet_results: {
          result: {
            ...parent.itemContent.tweet_results.result,
            counts: { reply_count: 3 },
          },
        },
      },
    },
  }

  observe(relevance, thread([first, replies, bottom], false), 1)
  const expansion = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddToModule',
            module_items: [{ item: item('63', '60') }],
          },
        ],
      },
    },
  }

  expect(
    observe(request({ focalTweetId: '50', cursor: 'nested' }), expansion, 2),
  ).toBeUndefined()
  const terminal = thread([
    {
      entryId: 'conversationthread-62',
      content: { items: [{ item: item('62', '50') }] },
    },
    bottom,
  ])
  const result = v.parse(
    CheckSchema,
    observe(request({ focalTweetId: '50', cursor: 'next' }), terminal, 3),
  )

  expect(result).toMatchObject({
    relevance: {
      ids: ['60', '62'],
      complete: false,
      diagnostics: { expected: 3, pagination: 'endWithCursor', issues: [] },
    },
  })
})

test('compares the union of direct replies including folds only against a stable reported count', () => {
  const ids = Array.from({ length: 104 }, (_, i) => String(i + 1))
  const diagnostics = {
    expected: 113,
    pagination: 'endWithCursor' as const,
    nested: true,
    issues: [],
  }
  const check = {
    kind: 'thread' as const,
    target: '500',
    relevance: {
      ids,
      complete: false,
      diagnostics,
      previews: ids.slice(96).map(id => ({
        id,
        source: 'spamSection' as const,
      })),
    },
    recency: { ids: ids.slice(0, 96).reverse(), complete: false, diagnostics },
  }

  expect(getReplyComparison(check)).toMatchObject({
    loaded: 104,
    difference: 9,
    filtered: { shared: 96, relevance: 0, recency: 0 },
    coverage: { relevance: 8, recency: 0, covered: false },
  })
  const recency = { ...check.recency, ids: ['105', '105', '1'] }

  expect(getReplyComparison({ ...check, recency })).toMatchObject({
    loaded: 105,
    difference: 8,
  })

  for (const expected of [undefined, 114]) {
    expect(
      getReplyComparison({
        ...check,
        recency: { ...recency, diagnostics: { ...diagnostics, expected } },
      })?.difference,
    ).toBeUndefined()
  }
})

test('compares two viewers by direct reply ID across sorts without counting rank changes twice', () => {
  const diagnostics = {
    expected: 6,
    nested: false,
    issues: [],
    pagination: 'endWithCursor' as const,
  }
  const list = (...ids: string[]) => ({
    ids,
    diagnostics,
    complete: false,
  })
  const current = {
    kind: 'thread' as const,
    target: '50',
    viewer: account,
    relevance: list('1', '2', '3', '3'),
    recency: list('3', '1'),
  }
  const earlier = {
    ...current,
    viewer: other,
    relevance: list('2', '1', '4'),
    recency: list('4', '3'),
  }
  const unrelated = [
    undefined,
    current,
    { ...earlier, viewer: undefined },
    { ...earlier, target: '55' },
    { ...earlier, relevance: undefined },
  ]

  expect(getViewerComparison(current, unrelated)).toBeUndefined()
  expect(
    getViewerComparison({ ...current, recency: undefined }, [earlier]),
  ).toBeUndefined()
  expect(getViewerComparison(current, [...unrelated, earlier])).toMatchObject({
    relevance: {
      shared: 2,
      loaded: 4,
      onlyCurrent: ['3'],
      onlyPrevious: ['4'],
    },
    recency: { shared: 1, loaded: 3, onlyCurrent: ['1'], onlyPrevious: ['4'] },
    union: { shared: 3, loaded: 4, onlyCurrent: [], onlyPrevious: ['4'] },
    difference: 2,
  })
  const reordered = {
    ...earlier,
    relevance: list('3', '2', '1'),
    recency: list('1', '3'),
  }

  expect(getViewerComparison(current, [reordered])?.union).toEqual({
    shared: 3,
    loaded: 3,
    onlyCurrent: [],
    onlyPrevious: [],
  })

  for (const expected of [undefined, 7]) {
    expect(
      getViewerComparison(current, [
        {
          ...earlier,
          recency: {
            ...earlier.recency,
            diagnostics: { ...diagnostics, expected },
          },
        },
      ])?.difference,
    ).toBeUndefined()
  }
})

test('compares original ranks and confirmed folds independently for each viewer and sort', () => {
  const list = (ids: string[], folded: string[]) => ({
    ids,
    complete: false,
    previews: ids
      .filter(id => id !== '4')
      .map(id => ({
        id,
        source: folded.includes(id)
          ? ('spamSection' as const)
          : ('mainList' as const),
      })),
  })
  const current = {
    kind: 'thread' as const,
    target: '50',
    viewer: account,
    relevance: list(['1', '2', '3', '4', '5', '6'], ['3', '6']),
    recency: list(['4', '2'], []),
  }
  const previous = {
    ...current,
    viewer: other,
    relevance: list(['5', '7', '3', '1', '4', '2'], ['2', '7']),
    recency: list(['4', '2'], []),
  }
  const result = getViewerComparison(current, [previous])!

  expect(result.relevance).toMatchObject({
    shared: 5,
    rankChanges: 4,
    foldChanges: 2,
    unknownSources: 1,
    onlyCurrent: ['6'],
    onlyPrevious: ['7'],
  })
  expect(
    result.relevance.replies.map(reply => [
      reply.id,
      reply.gap,
      reply.foldChanged,
    ]),
  ).toEqual([
    ['2', 4, true],
    ['3', 0, true],
    ['5', 4, false],
    ['1', 3, false],
    ['4', 1, false],
  ])
  expect(result.relevance.replies[0]).toMatchObject({
    current: { rank: 2, source: 'mainList' },
    previous: { rank: 6, source: 'spamSection' },
  })
  expect(result.recency).toMatchObject({
    rankChanges: 0,
    foldChanges: 0,
    shared: 2,
  })
  expect(result.union).not.toHaveProperty('replies')
  const reverse = getViewerComparison(previous, [current])!

  expect(reverse.relevance.replies[0]).toMatchObject({
    id: '2',
    gap: 4,
    current: { rank: 6, source: 'spamSection' },
    previous: { rank: 2, source: 'mainList' },
  })
})

test('treats missing sources and unverified branches as unknown and uses first occurrence ranks', () => {
  const current = {
    kind: 'thread' as const,
    target: '50',
    viewer: account,
    relevance: {
      ids: ['2', '1', '2'],
      complete: false,
      previews: [{ id: '2', source: 'unknownSource' as const }],
    },
    recency: { ids: [], complete: false },
  }
  const previous = {
    ...current,
    viewer: other,
    relevance: {
      ids: ['1', '2'],
      complete: false,
      previews: [
        { id: '1', source: 'spamSection' as const },
        { id: '2', source: 'spamSection' as const },
      ],
    },
  }
  const result = getViewerComparison(current, [previous])!

  expect(result.relevance).toMatchObject({
    shared: 2,
    unknownSources: 2,
    foldChanges: 0,
    rankChanges: 2,
  })
  expect(result.relevance.replies[0]).toMatchObject({
    id: '2',
    current: { rank: 1, source: 'unknownSource' },
  })
})

test('searches shared replies as strings and combines inclusive gaps with confirmed sections', () => {
  const id = '2137127995785765022'
  const ids = [id, '2', '3', '4']
  const list = {
    ids,
    complete: false,
    previews: [
      { id, author: 'Some_User', source: 'spamSection' as const },
      { id: '2', source: 'mainList' as const },
      { id: '3', source: 'spamSection' as const },
    ],
  }
  const current = {
    kind: 'thread' as const,
    target: '50',
    viewer: account,
    relevance: list,
    recency: list,
  }
  const prior = {
    ...current,
    viewer: other,
    relevance: {
      ...list,
      ids: [...ids].reverse(),
      previews: [
        { id, excerpt: 'sample', source: 'mainList' as const },
        ...list.previews.slice(1),
      ],
    },
  }
  const { replies } = getViewerComparison(current, [prior])!.relevance

  expect(
    filterViewerReplies(replies, ' @sOME_ ', 3, 3, 'foldChanged'),
  ).toMatchObject([
    {
      id,
      author: 'Some_User',
      excerpt: 'sample',
      current: { rank: 1 },
      previous: { rank: 4 },
    },
  ])
  expect(filterViewerReplies(replies, id, '', '', 'allSections')).toHaveLength(
    1,
  )
  expect(
    filterViewerReplies(replies, '65022', 0, 2, 'allSections'),
  ).toHaveLength(0)
  expect(
    filterViewerReplies(replies, 'user', 0, '', 'bothFolded'),
  ).toHaveLength(0)
  expect(filterViewerReplies(replies, '', 1, 1, 'bothFolded')).toMatchObject([
    { id: '3' },
  ])
  expect(filterViewerReplies(replies, '', 0, 1, 'bothMain')).toMatchObject([
    { id: '2' },
  ])
  expect(
    filterViewerReplies(
      replies,
      '@other',
      0,
      '',
      'unknownSource',
      new Map([['4', { id: '4', author: 'Other', source: 'mainList' }]]),
    ),
  ).toMatchObject([{ id: '4', current: { source: 'unknownSource' } }])
  expect(filterViewerReplies(replies, '', 4, 2, 'allSections')).toEqual([])
  expect(replies).toHaveLength(4)
})
