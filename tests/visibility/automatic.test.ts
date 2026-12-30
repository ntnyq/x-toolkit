import { parseHTML } from 'linkedom'
import * as v from 'valibot'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  CHECK_ACTIONS,
  CHECK_REASONS,
  CHECK_WAITING,
  REPLY_SORTS,
} from '~/features/visibility/constants/automatic'
import { runAutomatic } from '~/features/visibility/utils/automatic'
import { getCheck } from '~/features/visibility/utils/checks'
import {
  advancePage,
  hasAccountSuggestion,
  includeRenderedPosts,
} from '~/features/visibility/utils/controls'
import { enableBackgroundFrames } from '~/features/visibility/utils/frames'
import {
  createSignalsSchema,
  mergeSignals,
  SignalsSchema,
} from '~/features/visibility/utils/profile'

const tabs = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  get: vi.fn(),
  sendMessage: vi.fn(),
  onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { tabs },
}))
const snapshot = { author: 'Example', userId: '123', signals: { samples: [] } }
const run = (signal = new AbortController().signal) =>
  runAutomatic(snapshot, signal, vi.fn())

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  let id = 0

  tabs.create.mockImplementation(async () => ({
    id: ++id,
    active: false,
    windowId: 1,
  }))
  tabs.get.mockResolvedValue({ active: false, windowId: 1 })
  tabs.remove.mockResolvedValue(undefined)
  tabs.update.mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('loads fresh samples, paginates Latest and checks both orders for five recent parents in inactive tabs', async () => {
  const samples = Array.from({ length: 6 }, (_, n) => ({
    id: String(100 + n),
    parent: String(10 + n),
  }))
  let pages = 0

  tabs.sendMessage.mockImplementation(async (_, { action, parent }) => {
    if (action === CHECK_ACTIONS.profile || action === CHECK_ACTIONS.replies) {
      return {
        status: CHECK_WAITING,
        snapshot: {
          ...snapshot,
          signals: {
            samples:
              action === CHECK_ACTIONS.profile ? [{ id: '200' }] : samples,
          },
        },
      }
    }

    if (!parent) {
      const ids =
        ++pages === 1 ? ['200'] : ['200', ...samples.map(item => item.id)]

      return {
        status: CHECK_WAITING,
        check: {
          kind: 'search',
          target: 'example',
          latest: { ids, complete: false },
          suggested: action === CHECK_ACTIONS.suggest ? false : undefined,
        },
      }
    }

    const result = { ids: [String(Number(parent) + 90)], complete: true }

    return {
      status: CHECK_WAITING,
      check: {
        kind: 'thread',
        target: parent,
        relevance: result,
        recency: action === REPLY_SORTS.recency ? result : undefined,
      },
    }
  })
  const task = run()

  await vi.runAllTimersAsync()
  const report = await task

  expect(report.issues).toEqual([
    { action: CHECK_ACTIONS.profile, reason: CHECK_REASONS.stalled },
  ])
  expect(report.limits).toEqual({ posts: 100, replies: 5 })
  expect(report.samples).toHaveLength(7)
  expect(report.search?.suggested).toBe(false)
  expect(pages).toBe(3)
  expect(report.threads.map(row => row.target)).toEqual([
    '15',
    '14',
    '13',
    '12',
    '11',
  ])
  expect(report.threads.every(row => row.recency && row.relevance)).toBe(true)
  expect(tabs.create).toHaveBeenCalledTimes(8)

  for (const [{ url, active }] of tabs.create.mock.calls) {
    expect(active).toBe(false)

    expect(url).toMatch(/^https:\/\/x\.com\//)
  }

  expect(
    tabs.create.mock.calls.slice(2).map(([{ url }]) => getCheck(url)?.kind),
  ).toEqual(['search', ...Array.from({ length: 5 }, () => 'thread')])

  expect(tabs.remove.mock.calls.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  expect(
    tabs.update.mock.calls.every(
      ([, options]) => options.muted && !options.active,
    ),
  ).toBe(true)
})

test('distinguishes absent posts, missing parents, missing suggestions and timeout', async () => {
  tabs.sendMessage.mockResolvedValue({ status: CHECK_WAITING, snapshot })
  const task = run()

  await vi.runAllTimersAsync()
  expect((await task).issues.map(item => item.reason)).toEqual([
    CHECK_REASONS.noPosts,
    CHECK_REASONS.noReplies,
    CHECK_REASONS.timeout,
    CHECK_REASONS.noSuggestion,
  ])
})

test('stops on a protected profile without sending a search request', async () => {
  tabs.sendMessage.mockResolvedValue({
    status: CHECK_WAITING,
    snapshot: { ...snapshot, signals: { samples: [], protected: true } },
  })
  const task = run()

  await vi.runAllTimersAsync()
  expect((await task).issues[0]?.reason).toBe(CHECK_REASONS.private)
  expect(tabs.create).toHaveBeenCalledTimes(1)
  expect(tabs.remove).toHaveBeenCalledWith(1)
})

test('leaves an activated temporary tab open and stops sending commands', async () => {
  const task = run()

  await vi.advanceTimersByTimeAsync(50)
  tabs.onActivated.addListener.mock.calls[0]![0]({ tabId: 1 })
  await vi.runAllTimersAsync()
  expect((await task).issues[0]?.reason).toBe(CHECK_REASONS.interrupted)
  expect(tabs.remove).not.toHaveBeenCalled()
  expect(tabs.sendMessage).not.toHaveBeenCalled()
})

test('cancelling releases the temporary tab and skips subsequent visits', async () => {
  const controller = new AbortController()
  const task = run(controller.signal)

  await vi.advanceTimersByTimeAsync(50)
  controller.abort()
  await vi.runAllTimersAsync()
  await task
  expect(tabs.remove.mock.calls).toEqual([[1]])
  expect(tabs.create).toHaveBeenCalledTimes(1)
})

test('only opens the matching sort and spam controls on hidden parent pages', () => {
  const { document } = parseHTML(
    '<html><main><article><button>Recent</button></article><button>Relevant</button></main></html>',
  )

  vi.stubGlobal('location', new URL('https://x.com/i/status/10'))
  vi.stubGlobal('document', document)
  Object.defineProperty(document, 'hasFocus', { value: () => true })
  const request = {
    type: 'advance-visibility',
    action: REPLY_SORTS.recency,
    author: 'example',
    parent: '10',
  } as const
  const labels: string[] = []

  document.addEventListener('click', event =>
    labels.push((event.target as HTMLElement).textContent ?? ''),
  )
  expect(advancePage(request, false)).toBe(CHECK_REASONS.interrupted)
  Object.defineProperty(document, 'hidden', { value: true })
  expect(advancePage({ ...request, parent: '20' }, false)).toBe(
    CHECK_REASONS.interrupted,
  )
  advancePage(request, false)
  document.body.innerHTML = '<button role="menuitem">Recent</button>'
  advancePage(request, false)
  document.querySelector('main')!.innerHTML =
    '<button>Show probable spam</button>'
  advancePage(request, true)
  expect(labels).toEqual(['Relevant', 'Recent', 'Show probable spam'])
})

test.each([
  { posts: 1, replies: 7 },
  { posts: 125, replies: 2 },
  { posts: 500, replies: 50 },
])(
  'checks $posts posts independently of $replies distinct reply parents',
  async limits => {
    const posts = Array.from({ length: 500 }, (_, index) => ({
      id: String(2000 - index),
    }))
    const replies = [
      { id: '900', parent: '30' },
      ...Array.from({ length: 50 }, (_, index) => ({
        id: String(1000 - index),
        parent: String(30 + index),
      })),
    ]
    let pages = 0

    tabs.sendMessage.mockImplementation(async (_, { action, parent }) => {
      if (
        action === CHECK_ACTIONS.profile
        || action === CHECK_ACTIONS.replies
      ) {
        const samples =
          action === CHECK_ACTIONS.profile
            ? posts.slice(0, 100 * ++pages)
            : replies

        return {
          status: CHECK_WAITING,
          snapshot: { ...snapshot, signals: { samples } },
        }
      }

      if (!parent) {
        return {
          status: CHECK_WAITING,
          check: {
            kind: 'search',
            target: 'example',
            latest: {
              ids: posts.slice(0, limits.posts).map(post => post.id),
              complete: false,
            },
            suggested: true,
          },
        }
      }

      const list = { ids: [], complete: true }

      return {
        status: CHECK_WAITING,
        check: {
          kind: 'thread',
          target: parent,
          relevance: list,
          recency: list,
        },
      }
    })
    const task = runAutomatic(
      snapshot,
      new AbortController().signal,
      vi.fn(),
      limits,
    )

    await vi.runAllTimersAsync()
    const report = await task

    expect(report.issues).toEqual([])
    expect(report.limits).toEqual(limits)
    expect(report.samples).toEqual(posts.slice(0, limits.posts))
    expect(report.replies).toEqual(replies.slice(1, limits.replies + 1))
    expect(report.threads).toHaveLength(limits.replies)
    expect(pages).toBe(Math.ceil(limits.posts / 100))
    expect(tabs.create).toHaveBeenCalledTimes(limits.replies + 3)
  },
)

test.each([
  { posts: 0, replies: 5 },
  { posts: 501, replies: 1 },
  { posts: 1.5, replies: 5 },
  { posts: 1, replies: 51 },
  { posts: 10, replies: -1 },
  { posts: 1, replies: 1.2 },
])(
  'rejects invalid counts $posts and $replies before opening tabs',
  async limits => {
    await expect(
      runAutomatic(snapshot, new AbortController().signal, vi.fn(), limits),
    ).rejects.toThrow()
    expect(tabs.create).not.toHaveBeenCalled()
  },
)

test('retains additional paginated samples only for automatic snapshots', () => {
  const first = {
    samples: Array.from({ length: 100 }, (_, n) => ({
      id: String(n + 1),
    })),
  }
  const extra = { samples: [{ id: '101', parent: '11' }] }

  expect(mergeSignals(first, extra).samples).toHaveLength(100)
  const extended = mergeSignals(first, extra, 500)

  expect(extended.samples).toHaveLength(101)
  expect(v.is(SignalsSchema, extended)).toBe(false)
  expect(v.is(createSignalsSchema(500), extended)).toBe(true)
})

test('continues paging the replies feed after reaching the conversation limit when posts are missing', async () => {
  let pages = 0

  tabs.sendMessage.mockImplementation(async (_, { action, parent }) => {
    const posts: { id: string; parent?: string }[] = [{ id: '100' }]

    if (action === CHECK_ACTIONS.replies) {
      posts.push(
        ...(++pages === 1
          ? [{ id: '101', parent: '20' }]
          : [
              { id: '101', parent: '20' },
              { id: '102', parent: '21' },
            ]),
      )
    }

    return {
      status: CHECK_WAITING,
      snapshot: { ...snapshot, signals: { samples: posts } },
      check: parent
        ? {
            kind: 'thread',
            target: parent,
            relevance: { ids: [], complete: true },
            recency: { ids: [], complete: true },
          }
        : {
            kind: 'search',
            target: 'example',
            latest: { ids: [], complete: true },
            suggested: true,
          },
    }
  })
  const task = runAutomatic(snapshot, new AbortController().signal, vi.fn(), {
    posts: 3,
    replies: 1,
  })

  await vi.runAllTimersAsync()
  expect((await task).samples).toHaveLength(3)
})

test('opens only the sort menu in the focal article even when another tweet has the same button', () => {
  const { document } = parseHTML(
    '<html><main><article data-testid="tweet"><a href="/x/status/11"></a><button aria-haspopup="menu">Relevant</button></article><article data-testid="tweet"><a href="/x/status/10"></a><button aria-haspopup="menu">Relevant</button></article></main></html>',
  )

  vi.stubGlobal('location', new URL('https://x.com/i/status/10'))
  vi.stubGlobal('document', document)
  vi.stubGlobal('window', { scrollTo: vi.fn() })
  Object.defineProperty(document, 'hidden', { value: true })
  const buttons = document.querySelectorAll('button')
  const click = vi.fn()

  buttons.forEach(button =>
    button.addEventListener('click', () => click(button)),
  )
  advancePage(
    {
      type: 'advance-visibility',
      action: REPLY_SORTS.recency,
      author: 'example',
      parent: '10',
    },
    false,
  )
  expect(click.mock.calls).toEqual([[buttons[1]]])
})

test('accepts only exact account suggestions from the current search dropdown', () => {
  const { document } = parseHTML(
    '<html><input data-testid="SearchBox_Search_Input" aria-owns="results" aria-expanded="true" value="example"><div id="results" role="listbox"><div role="option"><button><span>Go to @example</span></button></div><div role="option"><button data-testid="TypeaheadUser"><span>@example2</span></button></div></div></html>',
  )

  vi.stubGlobal('document', document)
  expect(hasAccountSuggestion('example')).toBe(false)
  document.querySelector('[data-testid="TypeaheadUser"] span')!.textContent =
    '@Example'
  expect(hasAccountSuggestion('example')).toBe(true)
  expect(hasAccountSuggestion('other')).toBe(false)
})

test('delivers suspended frames once and restores native scheduling on activation', () => {
  const { document } = parseHTML('<html></html>')
  const callbacks: FrameRequestCallback[] = []
  const request = (fn: FrameRequestCallback) => callbacks.push(fn)
  const cancel = vi.fn()

  vi.stubGlobal('document', document)
  vi.stubGlobal('window', {
    requestAnimationFrame: request,
    cancelAnimationFrame: cancel,
    setTimeout,
    clearTimeout,
  })
  enableBackgroundFrames()
  const delivered = vi.fn()
  const stopped = vi.fn()

  window.requestAnimationFrame(delivered)
  window.cancelAnimationFrame(window.requestAnimationFrame(stopped))
  vi.advanceTimersByTime(200)
  callbacks.forEach(fn => fn(200))
  expect(delivered).toHaveBeenCalledTimes(1)
  expect(stopped).not.toHaveBeenCalled()
  document.dispatchEvent(new document.defaultView!.Event('visibilitychange'))
  expect(window.requestAnimationFrame).toBe(request)
  expect(window.cancelAnimationFrame).toBe(cancel)
})

test('retries a missing recent order in the same inactive tab and retains the original relevance ranks', async () => {
  let latest = false

  tabs.update.mockImplementation(async (_, options) => {
    if (options.url) {
      latest =
        new URL(options.url).searchParams.get('sort_replies')
        === REPLY_SORTS.recency
    }
  })
  const list = { ids: ['101'], complete: true }

  tabs.sendMessage.mockImplementation(async (_, { parent }) => ({
    status: CHECK_WAITING,
    snapshot: {
      ...snapshot,
      signals: { samples: [{ id: '101', parent: '10' }] },
    },
    check: parent
      ? {
          kind: 'thread',
          target: parent,
          ...(latest ? { recency: list } : { relevance: list }),
        }
      : { kind: 'search', target: 'example', latest: list, suggested: true },
  }))
  const task = runAutomatic(snapshot, new AbortController().signal, vi.fn(), {
    posts: 1,
    replies: 1,
  })

  await vi.runAllTimersAsync()
  const report = await task

  expect(report.threads[0]).toMatchObject({ relevance: list, recency: list })
  expect(report.issues).toEqual([])
  expect(tabs.create).toHaveBeenCalledTimes(4)
  expect(tabs.update).toHaveBeenCalledWith(4, {
    url: 'https://x.com/i/status/10?sort_replies=recency#xtk-visibility-auto',
  })
})

test('keeps paging while scroll advances toward the next virtualized batch', async () => {
  let pages = 0

  tabs.sendMessage.mockImplementation(async (_, { action, parent }) => {
    if (action === CHECK_ACTIONS.replies) {
      pages++
    }

    const list = { ids: ['101', '100'], complete: true }

    return {
      status: CHECK_WAITING,
      scrollTop: pages * 1500,
      snapshot: {
        ...snapshot,
        signals: {
          samples: [
            { id: '101', parent: '10' },
            ...(pages >= 11 ? [{ id: '100' }] : []),
          ],
        },
      },
      check: parent
        ? { kind: 'thread', target: parent, relevance: list, recency: list }
        : { kind: 'search', target: 'example', latest: list, suggested: true },
    }
  })
  const task = runAutomatic(snapshot, new AbortController().signal, vi.fn(), {
    posts: 2,
    replies: 1,
  })

  await vi.runAllTimersAsync()
  expect((await task).samples).toHaveLength(2)
})

test('supplements missing timeline entries only from the profile author and preserves captured parents', () => {
  const article = (path: string, extra = '') =>
    `<article data-testid="tweet">${extra}<div data-testid="User-Name"><a href="${path}"><time></time></a></div></article>`
  const { document } = parseHTML(
    `<html><main>${article('/example/status/1')}${article('/Example/status/2')}${article('/other/status/3')}${article('/example/status/4', '<div data-testid="socialContext"></div>')}</main></html>`,
  )

  vi.stubGlobal('document', document)
  const result = includeRenderedPosts({
    ...snapshot,
    signals: { samples: [{ id: '1', parent: '10' }] },
  })

  expect(result.signals.samples).toEqual([
    { id: '1', parent: '10' },
    { id: '2' },
  ])
})
