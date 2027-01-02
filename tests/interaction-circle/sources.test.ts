import { expect, test } from 'vitest'
import {
  matchesOperation,
  parseCirclePage,
  parseCircleProfile,
} from '~/features/interaction-circle/utils/capture'
import {
  findCircleSource,
  getCircleUrl,
} from '~/features/interaction-circle/utils/route'

function tweet(
  id: string,
  actor: string,
  legacy: Record<string, unknown> = {},
) {
  return {
    __typename: 'Tweet',
    rest_id: id,
    details: { created_at_ms: '1700000000000' },
    core: {
      user_results: {
        result: {
          rest_id: actor,
          avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/a.jpg' },
        },
      },
    },
    legacy,
  }
}

function timeline(instructions: unknown[]) {
  return {
    data: {
      user: {
        result: {
          rest_id: '1',
          profile_user_replies_timeline: { timeline: { instructions } },
        },
      },
    },
  }
}

test('restricts marked documents and operations to their bound source', () => {
  const url = getCircleUrl('replies', 'owner', crypto.randomUUID())

  expect(findCircleSource(new URL(url).hash)).toBe('replies')
  expect(findCircleSource('#xtk-circle-replies/invalid')).toBeUndefined()
  expect(
    matchesOperation('/i/api/graphql/v/UserRepliesTimeline', 'replies'),
  ).toBe(true)
  expect(matchesOperation('/graphql/v/Likes', 'replies')).toBe(false)
  expect(parseCirclePage(timeline([]), '2', 'replies')).toBeUndefined()
})
test('attributes each action to distinct peers and ignores nested posts, ads, pins and self actions', () => {
  const entities = {
    user_mentions: [{ id_str: '2' }, { id_str: '3' }, { id_str: '1' }],
  }
  const reply = tweet('11', '1', {
    in_reply_to_user_id_str: '2',
    entities,
    full_text: 'private text',
    quoted_status_result: { result: tweet('10', '2') },
  })
  const original = tweet('15', '4')

  original.details.created_at_ms = '1600000000000'
  const repost = tweet('12', '1', {
    retweeted_status_result: { result: original },
    entities,
  })
  const quote = tweet('13', '1', {
    quoted_status_result: { result: { tweet: original } },
  })
  const page = parseCirclePage(
    timeline([
      {
        entries: [
          {
            content: {
              items: [
                { item: { itemContent: { tweet_results: { result: reply } } } },
              ],
            },
          },
          repost,
          quote,
          tweet('14', '1', { in_reply_to_user_id_str: '1' }),
          { promotedMetadata: {}, reply },
          { type: 'TimelinePinEntry', reply },
          { ...reply, details: {} },
          tweet('22', '2'),
        ],
      },
    ]),
    '1',
    'replies',
  )

  expect(page?.events.map(e => [e.kind, e.peerId, e.occurredAtMs])).toEqual([
    ['reply', '2', 1700000000000],
    ['mention', '3', 1700000000000],
    ['repost', '4', 1700000000000],
    ['quote', '4', 1700000000000],
  ])
  expect(page?.profiles.find(p => p.userId === '2')?.avatarUrl).toContain(
    'pbs.twimg.com',
  )
  expect(JSON.stringify(page)).not.toContain('private text')
})
test('reads explicit incoming actions, suppresses notification summaries and keeps cursors in memory', () => {
  const action = tweet('21', '2', { in_reply_to_user_id_str: '1' })
  const instructions = [
    {
      entries: [
        action,
        { notification_icon: 'like', template: { target_objects: [action] } },
        tweet('22', '3', { in_reply_to_user_id_str: '9' }),
        { cursorType: 'Bottom', value: 'secret' },
      ],
    },
    { type: 'TimelineTerminateTimeline', direction: 'Bottom' },
  ]
  const payload = {
    data: {
      viewer_v2: {
        user_results: {
          result: { notification_timeline: { timeline: { instructions } } },
        },
      },
    },
  }
  const cursors = new Set<string>()
  const page = parseCirclePage(payload, '1', 'mentions', cursors)

  expect(page?.events).toEqual([
    {
      actionPostId: '21',
      direction: 'incoming',
      peerId: '2',
      kind: 'reply',
      occurredAtMs: 1700000000000,
    },
  ])
  expect(page).toMatchObject({ advanced: true, terminal: true })
  expect(JSON.stringify(page)).not.toContain('secret')
  expect(parseCirclePage(payload, '1', 'mentions', cursors)?.advanced).toBe(
    false,
  )
})

test('binds profile lookups to the top-level X account and public avatar host', () => {
  const url = getCircleUrl('profile', 'peer', crypto.randomUUID())

  expect(findCircleSource(new URL(url).hash)).toBe('profile')
  expect(matchesOperation('/graphql/v/UserByScreenName', 'profile')).toBe(true)
  expect(matchesOperation('/graphql/v/UserRepliesTimeline', 'profile')).toBe(
    false,
  )
  const user = {
    rest_id: '2',
    core: { screen_name: 'peer' },
    avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/a.jpg' },
  }

  expect(parseCircleProfile({ data: { user: { result: user } } })).toEqual({
    userId: '2',
    handle: 'peer',
    avatarUrl: user.avatar.image_url,
  })
  user.avatar.image_url = 'https://example.org/a.jpg'
  expect(
    parseCircleProfile({ data: { user: { result: user } } }),
  ).toBeUndefined()
})

test('ends a mentions continuation containing only a non-advancing cursor', () => {
  const cursors = new Set<string>()
  const cursor = (cursorType: string, value: string) => ({
    content: {
      __typename: 'TimelineTimelineCursor',
      cursor_type: cursorType,
      value,
    },
  })
  const read = (entries: unknown[], extra: unknown[] = []) => {
    const instructions = [
      { __typename: 'TimelineAddEntries', entries },
      { __typename: 'TimelineClearEntriesUnreadState' },
      { __typename: 'TimelineMarkEntriesUnreadGreaterThanSortIndex' },
      ...extra,
    ]
    const result = { notification_timeline: { timeline: { instructions } } }

    return parseCirclePage(
      { data: { viewer_v2: { user_results: { result } } } },
      '1',
      'mentions',
      cursors,
    )
  }
  const top = cursor('Top', 'head')
  const bottom = cursor('Bottom', 'tail')

  expect(read([top])?.terminal).toBe(false)
  expect(read([top, tweet('21', '2'), bottom])).toMatchObject({
    advanced: true,
    terminal: false,
    posts: [{ id: '21' }],
  })
  expect(read([top])).toMatchObject({
    advanced: false,
    terminal: true,
    posts: [],
  })
  expect(read([bottom])?.terminal).toBe(true)
  expect(read([])?.terminal).toBe(false)
  expect(read([cursor('Gap', 'gap')])?.terminal).toBe(false)
  expect(read([cursor('Bottom', '')])?.terminal).toBe(false)
  expect(read([top, { notification_icon: 'like' }])?.terminal).toBe(false)
  expect(
    read(
      [top],
      [{ __typename: 'TimelineAddEntries', entries: [tweet('22', '2')] }],
    )?.terminal,
  ).toBe(false)
  expect(read([cursor('Bottom', 'next')])).toMatchObject({
    advanced: true,
    terminal: false,
  })
})
