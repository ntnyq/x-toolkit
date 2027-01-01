import { expect, test, vi } from 'vitest'
import {
  isCaptureUrl,
  shouldParseJson,
} from '~/entrypoints/content/capturePolicy'

test('capture stays scoped to eligible API paths and the active circle operation', () => {
  vi.stubGlobal('location', new URL('https://x.com/home'))
  const timeline = 'https://api.x.com/graphql/abc/NotificationsTimeline'

  expect(isCaptureUrl(timeline)).toBe(false)
  expect(isCaptureUrl(timeline, 'posts')).toBe(false)
  expect(isCaptureUrl(timeline, 'mentions')).toBe(true)
  expect(isCaptureUrl('/i/api/graphql/abc/HomeTimeline')).toBe(true)

  for (const url of [
    '/i/api/1.1/dm/conversation',
    '/i/api/2/direct%5Fmessages',
    '/i/api/%xx',
    'https://example.org/i/api/2/feed',
    'http://x.com/i/api/2/feed',
  ]) {
    expect(isCaptureUrl(url, 'mentions')).toBe(false)
  }

  expect(shouldParseJson(timeline, 'text/html')).toBe(false)
  expect(shouldParseJson(timeline, null)).toBe(false)
  expect(shouldParseJson(timeline, 'application/json;charset=utf-8')).toBe(true)
})
