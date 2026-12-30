import { afterEach, expect, test, vi } from 'vitest'
import { REPLY_SORTS } from '~/features/visibility/constants/automatic'
import {
  getReplyCoverage,
  getReplyPositions,
  getReplyStatus,
} from '~/features/visibility/utils/checks'
import { createReplyScrollTracker } from '~/features/visibility/utils/scroll'
import type { ReplySort } from '~/features/visibility/constants/automatic'

function setup() {
  vi.useFakeTimers()
  const root = { scrollTop: 800, clientHeight: 200, scrollHeight: 1000 }
  const location = { href: 'https://x.com/example/status/50' }

  vi.stubGlobal('location', location)
  vi.stubGlobal('document', {
    scrollingElement: root,
    querySelector: () => null,
  })
  const onBottom = vi.fn()
  const tracker = createReplyScrollTracker(onBottom)

  function snapshot(updatedSort: ReplySort, recent = ['60', '62']) {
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
    onBottom,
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

  tracker.update(snapshot(REPLY_SORTS.relevance))
  scroll()
  const check = snapshot(REPLY_SORTS.recency)

  tracker.update(check)
  expect(getReplyCoverage(check)?.scrolledDifferent).toBe(false)
  scroll()
  expect(getReplyCoverage(check)).toMatchObject({
    scrolledDifferent: true,
    covered: false,
  })
  expect(getReplyPositions(check, '60')?.label).toBe('checks.loadedPosition')
  expect(getReplyStatus(check, '99')).toBe('checks.partial')
  const same = snapshot(REPLY_SORTS.recency, ['60', '61'])

  tracker.update(same)
  scroll()
  expect(getReplyCoverage(same)?.scrolledDifferent).toBe(false)
})

test('discards stale bottom measurements on page growth, navigation, viewer change and teardown', () => {
  const { tracker, scroll, snapshot, root, location } = setup()

  tracker.update(snapshot(REPLY_SORTS.relevance))
  scroll()
  const first = snapshot(REPLY_SORTS.recency)

  tracker.update(first)
  tracker.onScroll()
  root.scrollHeight += 500
  const next = snapshot(REPLY_SORTS.recency, ['60', '62', '63'])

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
  const other = snapshot(REPLY_SORTS.recency)

  other.viewer.viewerId = '2'
  tracker.update(other)
  scroll()
  expect(getReplyCoverage(other)?.scrolledDifferent).toBe(false)
})

test('waits for the visible list before recording a virtualized bottom', () => {
  const { tracker, scroll, snapshot } = setup()
  const check = snapshot(REPLY_SORTS.relevance)

  tracker.update(check)
  Object.assign(document, { hidden: true })
  scroll()
  expect(check.relevance.diagnostics).not.toHaveProperty('scrolled')
  Object.assign(document, { hidden: false })
  scroll()
  expect(check.relevance.diagnostics).toHaveProperty('scrolled', true)
})

test('saves a settled bottom without waiting for another page or report read', () => {
  const { tracker, snapshot, scroll, onBottom } = setup()
  const check = snapshot(REPLY_SORTS.relevance)

  tracker.update(check)
  expect(onBottom).not.toHaveBeenCalled()
  scroll()
  scroll()
  expect(onBottom).toHaveBeenCalledTimes(1)
  expect(onBottom).toHaveBeenCalledWith(check)
  expect(onBottom.mock.calls[0]?.[0].relevance.diagnostics.scrolled).toBe(true)
})
