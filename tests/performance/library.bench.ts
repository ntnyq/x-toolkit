import { expect, test } from 'vitest'
import { createDownloadMatcher } from '~/entrypoints/background/downloads/matching'
import {
  buildIndex,
  createFilters,
  createMatcher,
} from '~/features/bookmarks/utils/query'
import { createAccount } from '~/features/bookmarks/utils/repository'
import { aggregateInteractions } from '~/features/interaction-circle/utils/aggregate'
import type { DownloadRecord } from '~/features/downloads/types'

test('match a batch against 10,000 download records', async ({ bench }) => {
  const requests = Array.from({ length: 10000 }, (_, i) => ({
    type: 'download-video' as const,
    postId: String(i + 1),
    mediaIndex: 1,
    url: 'https://video.twimg.com/test.mp4',
  }))
  const records: DownloadRecord[] = requests.map((request, i) => ({
    id: i + 1,
    request,
    filename: 'test.mp4',
    state: 'complete',
  }))
  const batch = requests.slice(-50)
  const preferences = { saveAs: false, filenameTemplate: '{postId}' }

  function matchBatch() {
    const matcher = createDownloadMatcher(records, batch.length)

    return batch.flatMap(request =>
      matcher.findMatches({ request, filename: 'test.mp4', preferences }),
    )
  }

  expect(matchBatch()).toHaveLength(batch.length)
  await bench('index and match 50 requests', () => {
    matchBatch()
  }).run()
})

test('filter 10,000 local bookmarks', async ({ bench }) => {
  const owner = createAccount({ viewerId: '1', handle: 'user' })
  const rows = Array.from({ length: 10000 }, (_, i) =>
    buildIndex({
      id: String(i + 1),
      author: 'user',
      userId: '1',
      kind: 'original',
      text: i % 5 ? 'other' : 'Vue library',
      domains: [],
      media: [],
      empty: false,
      completeness: 'full',
      order: i,
      first: 1,
      last: 1,
      groups: [],
    }),
  )
  const matches = createMatcher(
    owner,
    { ...createFilters(), query: 'vue library' },
    new Map(),
  )

  expect(rows.filter(matches)).toHaveLength(2000)
  await bench('two search terms', () => {
    return rows.filter(matches)
  }).run()
})

test('rank 10,000 interactions from 500 accounts', async ({ bench }) => {
  const events = Array.from({ length: 10000 }, (_, i) => ({
    ownerId: '1',
    sources: [],
    actionPostId: String(i + 1),
    direction: 'incoming' as const,
    peerId: String((i % 500) + 2),
    kind: 'mention' as const,
    occurredAtMs: i,
  }))
  const query = {
    ownerId: '1',
    range: { startMs: 0, endMs: 10000 },
    limit: 50 as const,
  }

  expect(aggregateInteractions(events, query).participants).toBe(500)
  await bench('aggregate and rank', () => {
    aggregateInteractions(events, query)
  }).run()
})
