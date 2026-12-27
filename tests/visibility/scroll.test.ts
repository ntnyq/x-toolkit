import { afterEach, expect, test, vi } from 'vitest'
import {
  getReplyCoverage,
  getReplyPositions,
  getReplyStatus,
} from '~/features/visibility/checks'
import { createReplyScrollTracker } from '~/features/visibility/scroll'

function setup() {
  vi.useFakeTimers()
  const root = { scrollTop: 800, clientHeight: 200, scrollHeight: 1000 }
  const location = { href: 'https://x.com/example/status/50' }

  vi.stubGlobal('location', location)
  vi.stubGlobal('document', {
    scrollingElement: root,
    querySelector: () => null,
  })
  const tracker = createReplyScrollTracker()

  function snapshot(
    updatedSort: 'relevance' | 'recency',
    recent = ['60', '62'],
  ) {
    const result = (ids: string[]) => ({
      ids,
      complete: false,
      diagnostics: { pagination: 'more' as const, nested: false, issues: [] },
    })

    return {
      kind: 'thread' as const,
      target: '50',
      updatedSort,
      viewer: { viewerId: '1', handle: 'viewer' },
      relevance: result(['61', '60']),
      recency: result(recent),
    }
  }

  function scroll() {
    tracker.onScroll()
    vi.advanceTimersByTime(800)
  }

  return {
    tracker,
    scroll,
    root,
    location,
    snapshot,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('requires both scrolls and different direct replies without upgrading ranks or absence', () => {
  const { tracker, scroll, snapshot } = setup()

  tracker.update(snapshot('relevance'))
  scroll()
  const check = snapshot('recency')

  tracker.update(check)
  expect(getReplyCoverage(check)?.scrolledDifferent).toBe(false)
  scroll()
  expect(getReplyCoverage(check)).toMatchObject({
    scrolledDifferent: true,
    covered: false,
  })
  expect(getReplyPositions(check, '60')?.label).toBe('checks.loadedPosition')
  expect(getReplyStatus(check, '99')).toBe('checks.partial')
  const same = snapshot('recency', ['60', '61'])

  tracker.update(same)
  scroll()
  expect(getReplyCoverage(same)?.scrolledDifferent).toBe(false)
})

test('discards stale bottom measurements on page growth, navigation, viewer change and teardown', () => {
  const { tracker, scroll, snapshot, root, location } = setup()

  tracker.update(snapshot('relevance'))
  scroll()
  const first = snapshot('recency')

  tracker.update(first)
  tracker.onScroll()
  root.scrollHeight += 500
  const next = snapshot('recency', ['60', '62', '63'])

  tracker.update(next)
  vi.advanceTimersByTime(800)
  expect(getReplyCoverage(next)?.scrolledDifferent).toBe(false)
  root.scrollTop += 500
  tracker.onScroll()
  tracker.cancel()
  vi.advanceTimersByTime(800)
  expect(getReplyCoverage(next)?.scrolledDifferent).toBe(false)
  location.href = 'https://x.com/example/status/51'
  scroll()
  expect(getReplyCoverage(next)?.scrolledDifferent).toBe(false)
  location.href = 'https://x.com/example/status/50'
  const other = snapshot('recency')

  other.viewer.viewerId = '2'
  tracker.update(other)
  scroll()
  expect(getReplyCoverage(other)?.scrolledDifferent).toBe(false)
})
