import { expect, test, vi } from 'vitest'
import { handleAdStats } from '~/entrypoints/background/adStats'
import { AD_STATS_KEY } from '~/features/ad-stats/constants/counters'
import { readAdCounts } from '~/features/ad-stats/utils/model'

const storage = vi.hoisted(() => {
  function area() {
    const data: Record<string, unknown> = {}

    return {
      async get() {
        return {
          ...data,
        }
      },
      async set(values: Record<string, unknown>) {
        return Object.assign(data, values)
      },
      remove: async (key: string) => Reflect.deleteProperty(data, key),
    }
  }

  return {
    local: area(),
    session: area(),
  }
})

vi.mock('#imports', () => ({
  browser: {
    storage,
    runtime: {
      id: 'test',
      getURL: (path: string) => `chrome-extension://test${path}`,
    },
  },
}))
test('counts serialize across X tabs and only options can clear both stores', async () => {
  const x: Parameters<typeof handleAdStats>[1] = {
    id: 'test',
    frameId: 0,
    tab: { id: 1 },
    url: 'https://x.com/home',
  }
  const report = {
    type: 'record-hidden-ads',
    matches: ['home:header', 'trend:indicator'],
    structure: { postEntries: 15, unknownAd: 2 },
  }
  const reset = { type: 'clear-ad-stats' }

  expect(
    await handleAdStats({ ...report, structure: { 'home:header': 42 } }, x),
  ).toBe(false)
  expect(await handleAdStats({ ...report, postId: '1' }, x)).toBe(false)
  expect(await handleAdStats({ ...report, matches: ['other'] }, x)).toBe(false)
  expect(await handleAdStats(report, { ...x, frameId: 1 })).toBe(false)
  expect(
    await handleAdStats(report, { ...x, url: 'https://example.org' }),
  ).toBe(false)
  await Promise.all([handleAdStats(report, x), handleAdStats(report, x)])
  expect(await handleAdStats(reset, x)).toBe(false)

  for (const area of Object.values(storage)) {
    expect(readAdCounts((await area.get())[AD_STATS_KEY])).toEqual({
      'home:header': 2,
      'trend:indicator': 2,
      postEntries: 30,
      unknownAd: 4,
    })
  }

  await storage.session.remove(AD_STATS_KEY)
  await handleAdStats(report, x)
  expect(
    readAdCounts((await storage.session.get())[AD_STATS_KEY])['home:header'],
  ).toBe(1)
  expect(
    readAdCounts((await storage.local.get())[AD_STATS_KEY])['home:header'],
  ).toBe(3)
  expect(
    await handleAdStats(reset, {
      ...x,
      url: 'chrome-extension://test/options.html#interface-cleanup',
    }),
  ).toBe(true)

  for (const area of Object.values(storage)) {
    expect(await area.get()).toEqual({})
  }
})

test('keeps endpoint counts and nested field types separate across tabs', async () => {
  const sender = {
    id: 'test',
    frameId: 0,
    tab: { id: 2 },
    url: 'https://x.com/home',
  }
  const report = { type: 'record-hidden-ads', matches: ['responses'] }
  const field = {
    path: 'item.tweet_results.result.quick_promote_eligibility',
    kind: 'object',
    count: 31,
  }

  for (const structure of [
    { homeResponses: 1, promotedOn: 1, userEntries: 3 },
    { replyResponses: 1, promotedOn: 1, fields: [field] },
    { searchResponses: 1, promotedAbsent: 1 },
  ]) {
    expect(await handleAdStats({ ...report, structure }, sender)).toBe(true)
  }

  for (const area of Object.values(storage)) {
    const counts = readAdCounts((await area.get())[AD_STATS_KEY])

    expect(counts.promotedOn).toBe(2)
    expect(counts.operations).toEqual({
      homeResponses: { homeResponses: 1, promotedOn: 1, userEntries: 3 },
      replyResponses: { replyResponses: 1, promotedOn: 1, fields: [field] },
      searchResponses: { searchResponses: 1, promotedAbsent: 1 },
    })
  }

  await handleAdStats(
    { type: 'clear-ad-stats' },
    { id: 'test', url: 'chrome-extension://test/options.html' },
  )
})
