import process from 'node:process'
import { expect, test } from 'vitest'
import { createDownloadMatcher } from '~/entrypoints/background/downloads/matching'
import {
  buildIndex,
  createFilters,
  createMatcher,
} from '~/features/bookmarks/utils/query'
import { createAccount } from '~/features/bookmarks/utils/repository'
import {
  getSavedCounts,
  markSavedAttachment,
} from '~/features/bookmarks/utils/selectionStats'
import {
  aggregateInteractions,
  createInteractionAggregation,
} from '~/features/interaction-circle/utils/aggregate'
import { createRankingTable } from '~/features/interaction-circle/utils/rankingTable'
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

for (const size of [10000, 50000, 100000]) {
  test(`stream ${size} interactions from 500 peers`, async ({ bench }) => {
    const query = {
      ownerId: '1',
      range: { startMs: 0, endMs: size },
      limit: 50 as const,
    }

    function measure(sampleHeap?: () => void) {
      const aggregation = createInteractionAggregation(query)

      for (let start = 0; start < size; start += 512) {
        const page = Array.from(
          { length: Math.min(512, size - start) },
          (_, i) => ({
            ownerId: '1',
            sources: [],
            actionPostId: String(start + i),
            direction: 'incoming' as const,
            peerId: String(((start + i) % 500) + 2),
            kind: 'mention' as const,
            occurredAtMs: start + i,
          }),
        )

        aggregation.add(page)
        sampleHeap?.()
      }

      return aggregation.finish()
    }

    const baseline = process.memoryUsage().heapUsed
    let peak = baseline

    expect(
      measure(() => {
        peak = Math.max(peak, process.memoryUsage().heapUsed)
      }).totals.total,
    ).toBe(size)
    process.stdout.write(
      `Streamed ${size} events, sampled heap increase ${
        peak - baseline
      } bytes\n`,
    )
    await bench('generate pages and aggregate', () => {
      measure()
    }).run()
  })
}

test('summarize 50000 download receipts from 10000 bookmarks', async ({
  bench,
}) => {
  const receipts = Array.from({ length: 50000 }, (_, i) => ({
    postId: String(Math.floor(i / 5)),
    index: ((i % 5) % 4) + 1,
  }))

  const mark = markSavedAttachment
  const count = getSavedCounts

  function summarize() {
    const masks = new Map<string, number>()

    for (const { postId, index } of receipts) {
      mark(masks, postId, index)
    }

    return count(masks)
  }

  function summarizeSets() {
    const saved = new Map<string, Set<number>>()

    for (const { postId, index } of receipts) {
      const indices = saved.get(postId) ?? new Set<number>()

      indices.add(index)
      saved.set(postId, indices)
    }

    return new Map(Array.from(saved, ([id, indices]) => [id, indices.size]))
  }

  expect(summarize()).toEqual(summarizeSets())
  await bench('sets per post', summarizeSets).run()
  await bench('attachment bit masks', summarize).run()
})

for (const cardinality of [500, 10000, 20000, 50000]) {
  test(`rank 50000 decimal keys with ${cardinality} distinct long IDs`, async ({
    bench,
  }) => {
    const query = {
      ownerId: '1',
      range: { startMs: 1, endMs: 50001 },
      limit: 1000 as const,
    }
    const keys = Array.from(
      { length: 50000 },
      (_, i) => `12345678901234${((i * 7919) % cardinality) + 2}:${i}`,
    )

    function aggregateStrings() {
      const aggregation = createInteractionAggregation(query)

      for (const [i, key_] of keys.entries()) {
        const key = key_!

        aggregation.addInteraction(
          key.slice(0, key.indexOf(':')),
          50000 - i,
          'incoming',
          'mention',
        )
      }

      return aggregation.finish()
    }

    function aggregateSlots() {
      const table = createRankingTable(query.ownerId)

      for (const [i, key] of keys.entries()) {
        table.update(table.intern(key!, 0), 50000 - i, 'incoming', 'mention', 1)
      }

      return table.finish(query)
    }

    expect(aggregateSlots()).toEqual(aggregateStrings())
    await bench('string map', aggregateStrings).run()
    await bench('decimal columns', aggregateSlots).run()
  })
}
