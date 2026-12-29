import * as v from 'valibot'
import { expect, test } from 'vitest'
import { extractProfileAndPosts } from '~/features/archive/utils/sources/pageCapture'
import {
  getSampleKey,
  mergeSignals,
  SignalsSchema,
} from '~/features/visibility/utils/profile'
import {
  compareReports,
  getLabelHint,
  getReportKey,
  readHistory,
  ReportSchema,
} from '~/features/visibility/utils/report'

test('resets checks for changed posts, order or parents but retains results for flag updates', () => {
  const first = { id: '101', parent: '100' }
  const second = { id: '102' }
  const key = getSampleKey([first, second])

  expect(getSampleKey([{ ...first, age: true }, second])).toBe(key)
  expect(getSampleKey([first])).not.toBe(key)
  expect(getSampleKey([second, first])).not.toBe(key)
  expect(getSampleKey([first, { id: '103' }])).not.toBe(key)
  expect(getSampleKey([{ ...first, parent: '99' }, second])).not.toBe(key)
})

const user = {
  rest_id: '12',
  core: { screen_name: 'Example' },
  privacy: { protected: false },
  legacy: {
    possibly_sensitive: true,
    profile_interstitial_type: 'sensitive_media',
  },
}
const tweet = {
  rest_id: '101',
  core: { user_results: { result: user } },
  legacy: { possibly_sensitive: false, full_text: 'Example' },
}
const report = {
  period: { startDate: '2026-09-01', endDate: '2026-09-30' },
  postCount: 10,
  accountLabels: [{ label: 'DoNotAmplify', days: 4 }],
  postLabels: [{ label: 'SPAM_HIGH_RECALL', posts: 3 }],
}

test('filters reposts and unrelated authors and preserves explicit flags from a wrapped timeline post', () => {
  const entries = [
    {
      tweet,
      tweetInterstitial: { reason: { __typename: 'AgeBasedRestriction' } },
    },
    { ...tweet, rest_id: '102', legacy: { retweeted_status_id_str: '100' } },
    {
      ...tweet,
      rest_id: '103',
      core: { user_results: { result: { ...user, rest_id: '13' } } },
    },
  ].map((result, index) => ({
    entryId: `tweet-${index}`,
    content: { itemContent: { tweet_results: { result } } },
  }))
  const result = {
    ...user,
    timeline_v2: { timeline: { instructions: [{ entries }] } },
  }
  const data = { user: { result } }

  expect(extractProfileAndPosts({ data }, 'other')).toBeUndefined()
  const signals = extractProfileAndPosts({ data }, 'example')?.signals

  expect(signals).toEqual({
    protected: false,
    sensitive: true,
    warning: true,
    samples: [{ id: '101', sensitive: false, age: true }],
  })
})

test('keeps known flags across partial responses and limits unique samples', () => {
  const samples = Array.from({ length: 100 }, (_, i) => ({
    id: String(i + 1),
    sensitive: true,
  }))
  const current = { samples, graduated: false }
  const next = mergeSignals(
    current,
    v.parse(SignalsSchema, {
      samples: [{ id: '1', age: true }, { id: '101' }],
    }),
  )

  expect(next.graduated).toBe(false)
  expect(next.samples).toHaveLength(100)
  expect(next.samples[0]).toEqual({ id: '1', sensitive: true, age: true })
  expect(v.is(SignalsSchema, { samples: [...samples, ...samples] })).toBe(false)
  expect(v.is(SignalsSchema, { samples: [], protected: 'false' })).toBe(false)
})

test('normalizes current X downloads without retaining post ids or extraneous data', () => {
  expect(
    v.parse(ReportSchema, {
      ...report,
      extra: 'discard',
      postCount: '10',
      postLabels: [{ ...report.postLabels[0], postIds: ['123'] }],
    }),
  ).toEqual(report)
  expect(
    v.is(ReportSchema, { ...report, postLabels: [], accountLabels: [] }),
  ).toBe(true)
  expect(v.is(ReportSchema, { ...report, postCount: 2 })).toBe(false)
  expect(
    v.is(ReportSchema, {
      ...report,
      accountLabels: [{ label: 'X', days: 31 }],
    }),
  ).toBe(false)
  expect(
    v.is(ReportSchema, {
      ...report,
      period: { ...report.period, endDate: '2026-09-31' },
    }),
  ).toBe(false)
  expect(v.is(ReportSchema, {})).toBe(false)
})

test('keeps account days separate from post counts and includes removed labels', () => {
  const rows = compareReports(
    {
      ...report,
      accountLabels: [],
      postLabels: [{ label: 'DoNotAmplify', posts: 5 }],
    },
    report,
  )

  expect(rows.map(row => [row.kind, row.count, row.previous])).toEqual([
    ['posts', 5, 0],
    ['days', 0, 4],
    ['posts', 0, 3],
  ])
  expect(getLabelHint('DoNotAmplify')).toBe('visibility.amplify')
  expect(getLabelHint('SPAM_HIGH_RECALL')).toBe('visibility.spamRisk')
  expect(getLabelHint('FutureLabel')).toBe('visibility.other')
})

test('isolates aliases and skips malformed or mismatched saved reports', () => {
  const entry = { alias: 'example', report }
  const key = getReportKey(entry)
  const other = getReportKey({ ...entry, alias: 'other' })

  expect(other).not.toBe(key)
  const values: Record<string, string> = {
    [key]: JSON.stringify(entry),
    [other]: JSON.stringify(entry),
    'visibility:v1:bad': '{',
  }

  const storage = { ...values, getItem: (name: string) => values[name] ?? null }

  expect(readHistory(storage as unknown as Storage)).toEqual([entry])
})
