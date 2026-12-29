import { expect, test } from 'vitest'
import { filterAdRows, formatFieldPath } from '~/features/ad-stats/utils/rows'

test('ranks nonzero counters before pagination and retains session-only values', () => {
  const rows = [0, 1, 2, 3].map(session => ({
    key: String(session),
    label: 'Home',
    session,
    total: session === 1 ? 10 : 0,
  }))

  expect(filterAdRows(rows, '').map(row => row.session)).toEqual([1, 3, 2])
})
test('matches hidden path segments and JSON types without changing the copied path', () => {
  const path = 'itemContent.tweet_results.result.promoted_metadata'
  const row = {
    key: path,
    path,
    label: path,
    detail: 'object',
    session: 0,
    total: 1,
  }

  expect(formatFieldPath(path, 960)).toBe('itemContent…promoted_metadata')
  expect(formatFieldPath(path, 340)).toBe('item…metadata')
  expect(filterAdRows([row], ' TWEET_RESULTS ')).toEqual([row])
  expect(filterAdRows([row], 'object')[0]?.path).toBe(path)
  expect(filterAdRows([row], 'string')).toEqual([])
})
