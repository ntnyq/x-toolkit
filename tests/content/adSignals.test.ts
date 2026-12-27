import * as v from 'valibot'
import { expect, test } from 'vitest'
import { AdTimelineSchema, readAdTimeline } from '~/features/ad-stats/signals'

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
    unknownEntries: 1,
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
