import * as v from 'valibot'
import { expect, test } from 'vitest'
import {
  CheckSchema,
  compareChecks,
  getCheck,
  getReplyComparison,
  getReplyCoverage,
  getReplyPositions,
  getReplyStatus,
  getSearchNote,
} from '~/features/visibility/checks'
import { createCheckObserver } from '~/features/visibility/observe'
import { mergeSignals, readSample } from '~/features/visibility/profile'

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

  expect(switched).not.toHaveProperty('recency')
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
