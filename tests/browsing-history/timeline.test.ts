import { afterEach, expect, test, vi } from 'vitest'
import { computed, effectScope, onScopeDispose, shallowRef, watch } from 'vue'
import { MEDIA_KINDS } from '~/constants/media'
import { useBrowsingHistory } from '~/features/browsing-history/composables/useBrowsingHistory'
import { HISTORY_RESULTS } from '~/schemas/browsing-history/changes'
import { stubGlobals } from '../helpers/globals'
import type { HistoryRequest } from '~/schemas/browsing-history/messages'
import type { LinkedTask } from '~/schemas/browsing-history/model'

const visibility = shallowRef('visible')
const mock = vi.hoisted(() => ({
  sendMessage: vi.fn<(request: HistoryRequest) => Promise<unknown>>(),
  watch: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: {
      sendMessage: mock.sendMessage,
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}))
vi.mock('~/features/downloads/utils/downloadRecords', () => ({
  downloadRecords: { watch: mock.watch },
}))
vi.mock('@vueuse/core', async importOriginal => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useDocumentVisibility: () => visibility,
}))
vi.mock('~/features/browsing-history/composables/useHistoryAccounts', () => ({
  useHistoryAccounts() {
    return {
      viewerId: shallowRef('12'),
      preferences: shallowRef({ revision: 1, paused: false }),
      refresh: vi.fn(),
    }
  },
}))

afterEach(() => {
  vi.useRealTimers()
})

test('keeps downloaded pages mounted during progress, rechecks completion and stops polling hidden or idle tasks', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers()
  const scope = effectScope()
  const scrollTo = vi.fn()
  const stop = vi.fn()
  const task: LinkedTask = {
    viewerId: '12',
    postId: '201',
    id: 1,
    queueId: -1,
    startedAt: 1000,
    index: 1,
    kind: MEDIA_KINDS.video,
    state: 'in_progress',
    format: 'MP4',
    percent: 10,
  }
  let changed = () => {}
  let queries = 0
  let polls = 0

  onTestFinished(() => scope.stop())
  stubGlobals({
    computed,
    onScopeDispose,
    shallowRef,
    watch,
    location: new URL('https://example.com'),
    window: {
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      scrollY: 500,
      scrollTo,
    },
  })

  mock.watch.mockImplementation(callback => {
    changed = callback

    return stop
  })
  mock.sendMessage.mockImplementation(async request => {
    if (request.type === 'visits-tasks') {
      polls++

      return [{ ...task }]
    }

    if (request.type !== 'visits-query') {
      throw new Error(request.type)
    }

    queries++
    const start = request.cursor
      ? Number(request.cursor[1]) - 1
      : task.state === 'complete'
        ? 201
        : 200

    return {
      visits: Array.from({ length: 50 }, (_, index) => ({
        viewerId: '12',
        postId: String(start - index),
        day: '2026-12-16',
        first: 1,
        last: 1,
        source: 'home',
        media: [],
      })),
      cursor: [1, String(start - 49)],
      positions: [],
      tasks: [{ ...task }],
      total: start,
    }
  })
  const timeline = scope.run(useBrowsingHistory)!

  await vi.advanceTimersByTimeAsync(0)
  timeline.filters.value = { query: '', kind: '', behavior: 'downloaded' }
  await vi.advanceTimersByTimeAsync(1)
  await timeline.loadVisits({ append: true })
  expect(timeline.page.value?.visits).toHaveLength(100)
  const initial = queries

  task.percent = 41
  changed()
  await vi.advanceTimersByTimeAsync(200)
  expect(timeline.page.value?.tasks[0]?.percent).toBe(41)
  task.percent = 80
  await vi.advanceTimersByTimeAsync(1000)
  expect(timeline.page.value?.tasks[0]?.percent).toBe(80)
  expect(queries).toBe(initial)
  visibility.value = 'hidden'
  const count = polls

  changed()
  await vi.advanceTimersByTimeAsync(3000)
  expect(polls).toBe(count)
  task.state = 'complete'
  visibility.value = 'visible'
  await vi.advanceTimersByTimeAsync(300)
  expect(queries).toBe(initial + 2)
  expect(timeline.page.value?.visits).toHaveLength(100)
  expect(timeline.page.value?.visits[0]?.postId).toBe('201')
  expect(timeline.page.value?.cursor).toEqual([1, '102'])
  expect(scrollTo).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(3000)
  expect(polls).toBe(count + 1)
  scope.stop()
  expect(stop).toHaveBeenCalledOnce()
})

test('preserves visit navigation, removal scope and recording state when using named options', async ({
  onTestFinished,
}) => {
  const scope = effectScope()

  onTestFinished(() => scope.stop())
  stubGlobals({
    computed,
    onScopeDispose,
    shallowRef,
    watch,
    location: new URL('https://example.com'),
  })
  mock.watch.mockReturnValue(() => {})
  mock.sendMessage.mockResolvedValueOnce({
    visits: [],
    positions: [],
    tasks: [],
    total: 0,
  })
  const timeline = scope.run(useBrowsingHistory)!
  const visit = {
    viewerId: '12',
    postId: '201',
    day: '2026-12-16',
    first: 1,
    last: 1,
    source: 'home' as const,
    media: [],
  }

  mock.sendMessage.mockResolvedValueOnce(HISTORY_RESULTS.opened)
  await timeline.openVisit(visit)
  expect(mock.sendMessage).toHaveBeenLastCalledWith({
    type: 'visits-select',
    viewerId: '12',
    day: visit.day,
    postId: '201',
    source: undefined,
  })
  mock.sendMessage.mockResolvedValueOnce(HISTORY_RESULTS.opened)
  await timeline.openVisit(visit, { locate: true })
  expect(mock.sendMessage).toHaveBeenLastCalledWith({
    type: 'visits-locate',
    viewerId: '12',
    day: visit.day,
    postId: '201',
    source: 'home',
  })

  mock.sendMessage.mockResolvedValueOnce(1)
  await timeline.prepareRemoval(visit, { allDays: false })
  expect(timeline.removal.value).toEqual({
    expected: 1,
    range: { postId: '201', from: visit.day, to: visit.day },
  })
  mock.sendMessage.mockResolvedValueOnce(3)
  await timeline.prepareRemoval(visit, { allDays: true })
  expect(timeline.removal.value).toEqual({
    expected: 3,
    range: { postId: '201' },
  })

  for (const paused of [false, true]) {
    timeline.preferences.value!.paused = paused
    mock.sendMessage.mockResolvedValueOnce(true)
    await timeline.toggleRecordingPaused()
    expect(mock.sendMessage).toHaveBeenLastCalledWith({
      type: 'visits-save',
      preferences: { revision: 1, paused: !paused },
    })
  }
})
