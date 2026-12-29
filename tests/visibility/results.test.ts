import { expect, test } from 'vitest'
import {
  getReplyResult,
  summarizeResults,
} from '../../features/visibility/utils/results'

test('coverage uses the full supplied sample without imposing the local limit', () => {
  const samples = Array.from({ length: 100 }, (_, index) => ({
    id: String(index + 1),
  }))
  const latest = { ids: ['1', '21', '100', '101'], complete: false }

  expect(summarizeResults(samples, latest, [])).toMatchObject({
    hits: 3,
    total: 100,
  })
  expect(summarizeResults(samples.slice(0, 20), latest, [])).toMatchObject({
    hits: 1,
    total: 20,
  })
})

test('incomplete misses stay out of the reply denominator and rank counts', () => {
  const parent = { kind: 'thread', target: '10' } as const
  const list = { ids: ['11'], complete: true }
  const complete = { ...parent, relevance: list, recency: list }
  const replies = [
    getReplyResult(complete, '11'),
    getReplyResult(complete, '12'),
    getReplyResult({ ...parent, relevance: list }, '13'),
  ]

  expect(summarizeResults([], undefined, replies)).toMatchObject({
    latest: undefined,
    knownReplies: 2,
    visibleReplies: 1,
    comparableReplies: 2,
  })
})
