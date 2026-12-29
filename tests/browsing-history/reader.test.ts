import { expect, test } from 'vitest'
import {
  buildThread,
  getReaderRuns,
  mergeReaderPost,
  readReaderPost,
} from '~/features/reader/utils/posts'
import { extractMediaPosts } from '~/utils/video/posts'
import type { ReaderPost } from '~/features/reader/utils/posts'

function post(id: string, parent?: string, authorId = '7'): ReaderPost {
  return {
    id,
    parent,
    authorId,
    text: id,
    conversation: '1',
    tags: [],
    note: false,
    partial: false,
  }
}

function thread(selected: ReaderPost, ...others: ReaderPost[]) {
  return buildThread(
    selected,
    new Map([selected, ...others].map(item => [item.id, item])),
  )
}

test('reconstructs the selected author branch in reply order without crossing other authors or conversations', () => {
  const rows = thread(
    post('4', '2'),
    post('1'),
    post('5', '4'),
    post('3', '1', '8'),
    post('7', '3'),
    post('2', '1'),
    post('8', '2'),
    { ...post('6', '5'), conversation: '6' },
  )

  expect(rows.map(r => r.post.id)).toEqual(['1', '2', '4', '5'])
  expect(rows[1]?.branches.map(p => p.id)).toEqual(['8'])
})
test('prefers explicit thread links, isolates quotes, handles missing parents and terminates cycles', () => {
  const rows = thread(
    { ...post('2', '1'), parentAuthor: '7', quote: '5' },
    post('3', '2'),
    { ...post('4', '2'), thread: '1' },
    post('5'),
  )

  expect(rows[0]?.missing).toBe(true)
  expect(rows[0]?.quote?.id).toBe('5')
  expect(rows[1]?.post.id).toBe('4')
  expect(thread(post('1', '2'), post('2', '1'))).toHaveLength(2)
  expect(
    thread({ ...post('1'), authorId: undefined }, post('2', '1')),
  ).toHaveLength(1)
})
test('reads complete notes, then details and legacy without adding text-only posts to media', () => {
  const text = '长'.repeat(700)
  const tweet = {
    __typename: 'Tweet',
    rest_id: '1',
    legacy: { full_text: 'short', truncated: true },
    details: { full_text: 'details' },
    note_tweet: { note_tweet_results: { result: { text } } },
  }
  const posts: unknown[] = []

  expect(extractMediaPosts(tweet, t => posts.push(readReaderPost(t)))).toEqual(
    [],
  )
  expect(posts[0]).toMatchObject({ text, note: true, partial: false })
  expect(readReaderPost({ ...tweet, note_tweet: undefined })?.text).toBe(
    'details',
  )
  expect(
    readReaderPost({ ...tweet, details: undefined, note_tweet: undefined }),
  ).toMatchObject({ text: 'short', partial: true })
  expect(
    readReaderPost({ ...tweet, retweeted_status_result: {} }),
  ).toBeUndefined()
})
test('renders emoji offsets, mentions and Unicode tags while keeping markup inert', () => {
  const runs = getReaderRuns({
    ...post('1'),
    text: '😀Hi @one #中文 <script> javascript:alert(1)',
    tags: [{ from_index: 1, to_index: 3, richtext_types: ['Bold'] }],
  })

  expect(runs[1]).toMatchObject({ value: 'Hi', bold: true })
  expect(runs.filter(r => r.href).map(r => r.href)).toEqual([
    'https://x.com/one',
    'https://x.com/hashtag/%E4%B8%AD%E6%96%87',
  ])
})

test('links later reply metadata without replacing complete notes with previews', () => {
  const full = {
    ...post('2'),
    note: true,
    text: 'Complete note',
    author: 'alice',
  }
  const preview = {
    ...post('2', '1'),
    partial: true,
    text: 'Short',
    author: undefined,
  }
  const merged = mergeReaderPost(full, preview)

  expect(merged).toMatchObject({
    text: full.text,
    note: true,
    author: 'alice',
    partial: false,
  })
  expect(thread(merged, post('1')).map(row => row.post.id)).toEqual(['1', '2'])
  expect(mergeReaderPost(preview, full)).toEqual(merged)
})

test('joins redesigned replies only for matching authors and resolves quoted results', () => {
  const reply = readReaderPost({
    rest_id: '2',
    core: { user_results: { result: { rest_id: '7' } } },
    reply_to_results: { rest_id: '1' },
    reply_to_user_results: { result: { rest_id: '7' } },
    quoted_tweet_results: { result: { rest_id: '3' } },
    url_entities: [
      {
        expanded_url: 'https://x.com/author/status/3',
        url: 'https://t.co/Ab1',
      },
      {
        expanded_url: 'https://x.com/author/status/4',
        url: 'https://t.co/Other',
      },
    ],
    details: { full_text: 'https://t.co/Ab1' },
  })!

  expect(reply).toMatchObject({
    parent: '1',
    parentAuthor: '7',
    quote: '3',
    quoteUrl: 'https://t.co/Ab1',
  })
  expect(thread(reply, post('1'), post('3')).map(row => row.post.id)).toEqual([
    '1',
    '2',
  ])
  expect(thread({ ...reply, parentAuthor: '8' }, post('1'))).toHaveLength(1)
})
