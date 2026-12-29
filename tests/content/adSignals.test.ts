import * as v from 'valibot'
import { expect, test } from 'vitest'
import {
  addType,
  readRequestFlags,
} from '~/features/ad-stats/utils/diagnostics'
import {
  AdTimelineSchema,
  readAdTimeline,
} from '~/features/ad-stats/utils/signals'
import type { TypeCounts } from '~/features/ad-stats/utils/diagnostics'

function entry(id: string, extra: object = {}) {
  return {
    entryId: `tweet-${id}`,
    content: {
      itemContent: {
        tweet_results: {
          result: {
            rest_id: id,
            quoted_status_result: { result: { promotedMetadata: { id: '1' } } },
          },
        },
        ...extra,
      },
    },
  }
}

test('only direct promotion metadata and promoted tweet IDs are evidence', () => {
  const entries = [
    entry('1', { promotedMetadata: { value: 1 } }),
    entry('2', { promoted_metadata: true }),
    entry('3', { promotion: { ad: true } }),
    { ...entry('4'), entryId: 'promoted-tweet-4' },
    entry('5', { promotedMetadata: {}, promotion: false }),
    entry('x'),
  ]
  const report = readAdTimeline('/graphql/hash/HomeTimeline', {
    data: { home: { home_timeline_urt: { instructions: [{ entries }] } } },
  })

  expect(report?.items.map(item => item.source)).toEqual([
    'promotedMetadata',
    'promoted_metadata',
    'promotion',
    'entryId',
    null,
  ])
  expect(v.is(AdTimelineSchema, report)).toBe(true)

  for (const items of [
    [{ id: '1', source: 'ad' }],
    [{ id: '1', source: null, text: 'body' }],
    Array.from({ length: 501 }, () => ({
      id: '1',
      source: null,
    })),
  ]) {
    expect(v.is(AdTimelineSchema, { ...report, items })).toBe(false)
  }
})
test('classifies search replacements, module replies and unavailable timelines separately', () => {
  const instructions = [{ entry: entry('6') }]

  expect(
    readAdTimeline('/SearchTimeline', {
      data: {
        search_by_raw_query: {
          search_timeline: { timeline: { instructions } },
        },
      },
    }),
  ).toMatchObject({
    feed: 'search',
    parsed: true,
    items: [{ id: '6', source: null }],
  })
  const item = {
    itemContent: {
      promotedMetadata: true,
      tweet_results: {
        result: {
          __typename: 'TweetWithVisibilityResults',
          tweet: { legacy: { id_str: '7' } },
        },
      },
    },
  }

  expect(
    readAdTimeline('/TweetDetail', {
      data: {
        threaded_conversation_with_injections_v2: {
          instructions: [{ moduleItems: [{ item }] }],
        },
      },
    }),
  ).toMatchObject({
    feed: 'replies',
    items: [{ id: '7', source: 'promotedMetadata' }],
  })
  expect(readAdTimeline('/HomeLatestTimeline', {})).toMatchObject({
    feed: 'following',
    parsed: false,
  })
  expect(readAdTimeline('/UserTweets', {})).toBeUndefined()
})

test('classifies timeline entries and candidate fields without changing ad decisions or disclosing keys', () => {
  const entries = [
    entry('11', {
      sponsoredContent: { secret: 'private' },
      ad_slot: null,
      promotedLabel: false,
      address: 'ignored',
      payload: { ad: true },
    }),
    {
      content: {
        entryType: 'TimelineTimelineModule',
        items: [
          {
            item: entry('12', { promoted_metadata: {}, promotion: false })
              .content,
          },
        ],
      },
    },
    { content: { entryType: 'TimelineTimelineCursor' } },
    {
      entryId: 'sponsored-card-42',
      content: { itemContent: { itemType: 'TimelineSponsoredCard' } },
    },
    {
      entryId: 'promoted-tweet-42',
      content: { itemContent: { promotedMetadata: true } },
    },
  ]
  const report = readAdTimeline('/HomeTimeline', {
    data: { home: { home_timeline_urt: { instructions: [{ entries }] } } },
  })!

  expect(report.items).toEqual([
    { id: '11', source: null },
    { id: '12', source: null },
  ])
  expect(report.structure).toEqual({
    homeResponses: 1,
    postEntries: 3,
    missingPostIds: 1,
    moduleEntries: 1,
    cursorEntries: 1,
    otherEntries: 1,
    types: [{ name: 'TimelineSponsoredCard', count: 1 }],
    unknownEntries: 1,
    nestedAd: 1,
    fields: [{ path: 'item.payload.ad', kind: 'boolean', count: 1 }],
    unknownSponsor: 1,
    unknownAd: 1,
    unknownPromotion: 1,
    metadataFields: 2,
    promotionFields: 1,
    promotedIds: 1,
  })
  expect(v.is(AdTimelineSchema, report)).toBe(true)

  for (const structure of [
    { raw: 'private' },
    { postEntries: 0 },
    { unknownAd: 65536 },
    { unknownEntries: 1.2 },
    { 'home:api': 1 },
  ]) {
    expect(v.is(AdTimelineSchema, { ...report, structure })).toBe(false)
  }
})

test('distinguishes missing instructions, empty responses and cursor-only results', () => {
  expect(readAdTimeline('/TweetDetail', {})?.structure).toEqual({
    replyResponses: 1,
    missingInstructions: 1,
  })
  expect(
    readAdTimeline('/HomeLatestTimeline', {
      data: { home: { home_timeline_urt: { instructions: [] } } },
    })?.structure,
  ).toEqual({ followingResponses: 1, emptyEntries: 1 })
  const instructions = [{ entry: { content: { cursorType: 'Bottom' } } }]

  expect(
    readAdTimeline('/SearchTimeline', {
      data: {
        search_by_raw_query: {
          search_timeline: { timeline: { instructions } },
        },
      },
    })?.structure,
  ).toEqual({ searchResponses: 1, cursorEntries: 1 })
})

test('separates delivery permission and eligibility without storing variables', () => {
  const url = '/i/api/graphql/hash/HomeTimeline'
  const vars = {
    includePromotedContent: true,
    withQuickPromoteEligibilityTweetFields: false,
    rawQuery: 'private',
  }

  expect(
    readRequestFlags(
      `${url}?variables=${encodeURIComponent(JSON.stringify(vars))}`,
    ),
  ).toEqual({ promotedOn: 1, eligibilityOff: 1 })
  expect(
    readRequestFlags(
      url,
      JSON.stringify({ variables: { includePromotedContent: false } }),
    ),
  ).toEqual({ promotedOff: 1 })
  expect(readRequestFlags(`${url}?variables=%7B%7D`)).toEqual({
    promotedAbsent: 1,
  })
  expect(readRequestFlags(`${url}?variables=broken`)).toEqual({
    promotedUnknown: 1,
  })
  expect(
    readRequestFlags(
      url,
      JSON.stringify({
        variables: { withQuickPromoteEligibilityTweetFields: true },
      }),
    ),
  ).toEqual({ promotedAbsent: 1, eligibilityOn: 1 })
})

test('groups six other entries by safe type names, never by placement IDs', () => {
  const entries = [
    'TimelineUser',
    'TimelineUser',
    'TimelineUser',
    'TimelinePrompt',
    'TimelinePrompt',
    'private-123',
  ].map(itemType => ({
    entryId: 'private-42',
    content: { itemContent: { itemType } },
  }))
  const report = readAdTimeline('/HomeTimeline', {
    data: { home: { home_timeline_urt: { instructions: [{ entries }] } } },
  })!

  expect(report.structure.otherEntries).toBe(3)
  expect(report.structure.userEntries).toBe(3)
  expect(report.structure.types).toEqual([
    { name: 'TimelinePrompt', count: 2 },
    { name: 'Other', count: 1 },
  ])
  expect(
    v.is(AdTimelineSchema, {
      ...report,
      structure: { types: [{ name: 'tweet-123', count: 1 }] },
    }),
  ).toBe(false)
  const types: TypeCounts = []

  for (let i = 0; i < 40; i++) {
    addType(types, `TimelineUser${'A'.repeat(i)}`)
  }

  expect(types).toHaveLength(32)
  expect(types.at(-1)).toEqual({ name: 'Other', count: 9 })
})

test('nested markers remain diagnostic and exclude authors, quotes and media', () => {
  const entries = [
    entry('88', {
      details: { promotedState: true, adSlot: { sponsoredBy: true } },
      media: { adSlot: true },
      user_results: { adSlot: true },
    }),
  ]
  const report = readAdTimeline(
    '/HomeTimeline',
    { data: { home: { home_timeline_urt: { instructions: [{ entries }] } } } },
    { promotedOn: 1 },
  )!

  expect(report.structure).toEqual({
    postEntries: 1,
    homeResponses: 1,
    promotedOn: 1,
    nestedAd: 1,
    fields: [
      { path: 'item.details.promotedState', kind: 'boolean', count: 1 },
      { path: 'item.details.adSlot', kind: 'object', count: 1 },
      { path: 'item.details.*.sponsoredBy', kind: 'boolean', count: 1 },
    ],
    nestedSponsor: 1,
    nestedPromotion: 1,
  })
  expect(report.items).toEqual([{ id: '88', source: null }])
})

test('separates quick promotion eligibility from ad evidence for 199 detail items', () => {
  const entries = Array.from({ length: 199 }, (_, i) =>
    entry(String(i + 1), {
      tweet_results: {
        result: {
          rest_id: String(i + 1),
          quick_promote_eligibility: { eligibility: 'private' },
        },
      },
    }),
  )
  const report = readAdTimeline(
    '/TweetDetail',
    {
      data: {
        threaded_conversation_with_injections_v2: {
          instructions: [{ entries }],
        },
      },
    },
    { eligibilityOn: 1, promotedOn: 1 },
  )!

  expect(report.structure).toMatchObject({
    postEntries: 199,
    nestedPromotion: 199,
    quickEligibility: 199,
    fields: [
      {
        path: 'item.tweet_results.result.quick_promote_eligibility',
        kind: 'object',
        count: 199,
      },
    ],
  })
  expect(report.items.every(item => item.source === null)).toBe(true)
  expect(v.is(AdTimelineSchema, report)).toBe(true)
  expect(JSON.stringify(report)).not.toContain('private')

  for (const path of [
    'item.user.1234.ad',
    'item.details.secret',
    'item.details.sponsored-42',
  ]) {
    expect(
      v.is(AdTimelineSchema, {
        ...report,
        structure: { fields: [{ path, kind: 'string', count: 1 }] },
      }),
    ).toBe(false)
  }
})
