import { afterEach, expect, test, vi } from 'vitest'
import { shallowRef } from 'vue'
import { MEDIA_KINDS } from '~/constants/media'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { observeBrowsingHistory } from '~/entrypoints/content/browsingHistory'
import { extractEmbeddedPosts } from '~/entrypoints/content/embeddedPosts'
import { observeManualPlayback } from '~/entrypoints/content/manualPlayback'
import { getDefaults } from '~/features/browsing-history/utils/repository'
import { findGraphqlViewer } from '~/features/browsing-history/utils/viewer'
import { createArticle } from '../helpers/article'
import { createContentScriptContext } from '../helpers/contentScript'
import type { createPageMedia } from '~/entrypoints/content/pageMedia'
import type { HistoryRequest } from '~/schemas/browsing-history/messages'
import type { MediaPost } from '~/types/video'

const mock = vi.hoisted(() => ({
  addListener: vi.fn(),
  sendMessage: vi.fn<(request: HistoryRequest) => Promise<unknown>>(),
}))

vi.mock('#imports', () => ({
  browser: {
    runtime: {
      sendMessage: mock.sendMessage,
      id: 'test',
      onMessage: { addListener: mock.addListener, removeListener: vi.fn() },
    },
  },
}))
vi.mock('~/entrypoints/content/articleMedia', () => ({
  isQuotedContent: (article: { quote: boolean }) => article.quote,
  resolveArticlePostId: (article: { id: string }) => article.id,
}))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function createHistoryPage(
  hasNavId = true,
  getEmbeddedViewer?: () => ReturnType<typeof findGraphqlViewer>,
) {
  vi.useFakeTimers()
  const { ctx, events, invalidate, sendMessage } = createContentScriptContext()
  let scan = () => {}
  let focused = true
  const setFocused = (value: boolean) => {
    focused = value
    events.dispatchEvent(new Event(value ? 'focus' : 'blur'))
  }
  const reader = {
    ...getDefaults({ viewerId: '91', handle: 'reader' }),
    enabled: true,
    revision: 1,
  }
  const other = { ...reader, viewerId: '92', handle: 'other' }
  const findAccount = (id: string) =>
    [reader, other].find(account => account.viewerId === id)
  const nav = {
    dataset: { userId: hasNavId ? reader.viewerId : undefined },
    getAttribute() {
      return `/${findAccount(nav.dataset.userId ?? reader.viewerId)?.handle ?? ''}`
    },
    querySelector: () => null,
  }

  mock.sendMessage.mockImplementation(async request => {
    if (request.type === 'visits-scope') {
      return structuredClone(findAccount(request.viewerId) ?? null)
    }

    return true
  })
  vi.stubGlobal('document', {
    querySelector(selector: string) {
      if (getEmbeddedViewer) {
        return selector.includes('nav')
          && selector.includes(':has(a[href="/home"])')
          && !selector.includes('header')
          && selector.includes('a[href="/reader" i]')
          ? nav
          : null
      }

      return nav
    },
    visibilityState: 'visible',
    hasFocus: () => focused,
  })
  vi.stubGlobal('window', { setTimeout, clearTimeout, postMessage: vi.fn() })
  vi.stubGlobal('getComputedStyle', () => ({
    visibility: 'visible',
  }))
  vi.stubGlobal('location', new URL('https://x.com/home'))
  vi.stubGlobal('innerHeight', 600)
  vi.stubGlobal('innerWidth', 800)
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const article = {
    id: '101',
    entryId: '',
    top: 0,
    isConnected: true,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect() {
      return {
        top: article.top,
        bottom: article.top + 250,
        left: 0,
        right: 400,
        width: 400,
        height: 250,
      }
    },
  }
  const posts: MediaPost[] = []
  const page: ReturnType<typeof createPageMedia> = {
    snapshot: shallowRef({ posts, captureReady: true }),
    resolveArticleEntryId: () => article.entryId || article.id,
    findVisibleReplay: vi.fn(),
    findReaderMedia: () => [],
    findVisibleHlsVideo: vi.fn(),
    requestCachedMedia: vi.fn(),
    readSnapshot: vi.fn(),
    observeBody: vi.fn(),
    scheduleScan: vi.fn(),
    scan() {
      scan()

      return undefined
    },
    observe(callback) {
      scan = () => {
        const nodes = [
          article,
          { ...article, id: '800', quote: true },
          { ...article, id: '801', querySelector: () => ({}) },
        ]

        callback(nodes.map(createArticle))
      }
      scan()

      return vi.fn()
    },
  }
  const records = () =>
    mock.sendMessage.mock.calls.flatMap(([request]) =>
      request.type === 'visits-record' ? [request.event] : [],
    )

  const open = vi.fn()

  const listeners = { onViewer: vi.fn(), onHistoryViewer: vi.fn() }

  observeBrowsingHistory(ctx, page, open, getEmbeddedViewer, listeners)

  return {
    listeners,
    article,
    invalidate,
    nav,
    open,
    other,
    posts,
    reader,
    records,
    scan,
    setFocused,
    sendViewer({ viewerId, handle }: typeof reader) {
      sendMessage({
        channel: MEDIA_CAPTURE_CHANNEL,
        type: 'viewer',
        viewer: { viewerId, handle },
      })
    },
  }
}

test('cancels dwell on switching to a disabled account and waits for re-entry after clearing history', async () => {
  const { article, nav, other, reader, records, scan, setFocused } =
    createHistoryPage()

  other.enabled = false
  await vi.advanceTimersByTimeAsync(1499)
  expect(vi.getTimerCount()).toBe(1)
  nav.dataset.userId = other.viewerId
  scan()
  expect(vi.getTimerCount()).toBe(0)
  expect(mock.sendMessage).toHaveBeenLastCalledWith({
    type: 'visits-scope',
    viewerId: other.viewerId,
  })
  await vi.advanceTimersByTimeAsync(1500)
  expect(records()).toEqual([])

  nav.dataset.userId = reader.viewerId
  scan()
  await vi.advanceTimersByTimeAsync(1499)
  expect(records()).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(records()).toMatchObject([
    {
      viewerId: reader.viewerId,
      postId: article.id,
      action: 'view',
      revision: 1,
    },
  ])

  setFocused(false)
  reader.revision++
  const onMessage = mock.addListener.mock.lastCall?.[0]

  onMessage(
    { type: 'visits-invalidate', viewerId: reader.viewerId, range: {} },
    { id: 'test' },
    vi.fn(),
  )
  await vi.advanceTimersByTimeAsync(0)
  setFocused(true)
  scan()
  await vi.advanceTimersByTimeAsync(1500)
  expect(records()).toHaveLength(1)

  article.top = innerHeight
  scan()
  article.top = 0
  scan()
  await vi.advanceTimersByTimeAsync(1499)
  expect(records()).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(records()).toHaveLength(2)
  expect(records()[1]).toMatchObject({
    viewerId: reader.viewerId,
    postId: article.id,
    action: 'view',
    revision: 2,
  })
})

test('restarts foreground dwell for reused nodes, focus and viewer changes, and skips promoted or quoted posts', async () => {
  const { article, invalidate, nav, open, posts, records, scan, setFocused } =
    createHistoryPage()

  await vi.advanceTimersByTimeAsync(1499)
  article.id = '102'
  scan()
  await vi.advanceTimersByTimeAsync(1000)
  setFocused(false)
  await vi.advanceTimersByTimeAsync(1800)
  setFocused(true)
  await vi.advanceTimersByTimeAsync(1499)
  expect(records()).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(records()).toMatchObject([
    { viewerId: '91', postId: '102', media: [] },
  ])
  article.id = '103'
  scan()
  await vi.advanceTimersByTimeAsync(1400)
  nav.dataset.userId = ''
  scan()
  await vi.advanceTimersByTimeAsync(1600)
  expect(records()).toHaveLength(1)
  nav.dataset.userId = '92'
  scan()
  await vi.advanceTimersByTimeAsync(1500)
  expect(records()[1]).toMatchObject({ viewerId: '92', postId: '103' })
  article.id = '104'
  vi.stubGlobal('location', new URL('https://x.com/mori/status/104'))
  scan()
  await vi.advanceTimersByTimeAsync(31000)
  expect(records()[2]).toMatchObject({
    action: 'open',
    postId: '104',
    media: [],
  })
  posts.push({
    id: '104',
    text: '',
    media: [
      { id: '3_42', kind: MEDIA_KINDS.photo, hasHls: false, variants: [] },
    ],
  })
  scan()
  scan()
  await vi.advanceTimersByTimeAsync(0)
  const updates = mock.sendMessage.mock.calls.flatMap(([request]) =>
    request.type === 'visits-media' ? [request.event] : [],
  )

  expect(updates).toEqual([
    {
      at: records()[2]?.at,
      viewerId: '92',
      revision: 1,
      source: 'detail',
      postId: '104',
      media: [{ id: '42', kind: MEDIA_KINDS.photo }],
    },
  ])
  const focus = mock.addListener.mock.lastCall?.[0]
  const command = {
    type: 'visits-focus',
    viewerId: '92',
    postId: '104',
    expires: Date.now() + 5000,
    media: [
      { kind: MEDIA_KINDS.photo, id: '21' },
      { kind: MEDIA_KINDS.photo, id: '42' },
    ],
    completed: [1, 2],
  }

  focus(command, { id: 'test' }, vi.fn())
  expect(open).toHaveBeenCalledWith('104', [1])
  focus(
    { ...command, media: [{ kind: MEDIA_KINDS.photo }] },
    { id: 'test' },
    vi.fn(),
  )
  expect(open).toHaveBeenLastCalledWith('104', [])
  article.id = '105'
  article.entryId = 'broadcast-abc'
  posts.push({ id: article.entryId, broadcastId: 'abc', text: '', media: [] })
  vi.stubGlobal('location', new URL('https://x.com/home'))
  scan()
  await vi.advanceTimersByTimeAsync(1500)
  expect(records()[3]).toMatchObject({
    postId: '105',
    media: [{ kind: MEDIA_KINDS.replay }],
  })
  article.id = '106'
  scan()
  invalidate()
  await vi.advanceTimersByTimeAsync(1500)
  expect(records()).toHaveLength(4)
})

test('only explicit play gestures can credit later playback', () => {
  vi.useFakeTimers()
  const { ctx, events } = createContentScriptContext()
  const article = {}
  const player = { querySelector: vi.fn() }

  class Control {
    readonly name: string
    constructor(name: string) {
      this.name = name
    }
    matches() {
      return this.name === 'play'
    }
    getAttribute() {
      return this.name
    }
    closest(selector: string): unknown {
      if (selector.includes('slider')) {
        return this.name === 'seek' ? this : null
      }

      if (selector === 'article') {
        return article
      }

      return selector.includes('videoPlayer') ? player : this
    }
  }

  class Video extends Control {
    paused = true
    currentTime = 0
    playbackRate = 1
    controls = false
  }

  const video = new Video('video')

  player.querySelector.mockReturnValue(video)
  const record = vi.fn()

  vi.stubGlobal('document', {})
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('Element', Control)
  vi.stubGlobal('HTMLVideoElement', Video)
  observeManualPlayback(ctx, () => record)

  function dispatch(
    type: 'click' | 'keydown' | 'timeupdate',
    target: Control,
    key?: string,
  ) {
    const event = new Event(type)

    Object.defineProperties(event, {
      target: { value: target },
      isTrusted: { value: true },
    })

    if (key) {
      Object.assign(event, { key })
    }

    events.dispatchEvent(event)
  }

  function play(target?: Control, key?: string) {
    video.paused = true
    video.currentTime = 0

    if (target) {
      dispatch(key ? 'keydown' : 'click', target, key)
    }

    vi.advanceTimersByTime(800)
    video.paused = false

    for (let i = 1; i <= 4; i++) {
      video.currentTime = i
      vi.advanceTimersByTime(1000)
      dispatch('timeupdate', video)
    }
  }

  play()

  for (const name of ['volume', 'settings', 'seek', 'player']) {
    play(new Control(name))
    play(new Control(name), ' ')
  }

  video.controls = true
  play(video)
  expect(record).not.toHaveBeenCalled()
  video.controls = false
  play(new Control('play'))
  play(video, 'k')
  play(video, ' ')
  expect(record).toHaveBeenCalledTimes(3)
})

test('a settings retry asks the page for a missing viewer and checks the live navigation', () => {
  const { sendViewer, reader, other } = createHistoryPage(false)
  const onMessage = mock.addListener.mock.lastCall?.[0]
  const respond = vi.fn()

  vi.mocked(window.postMessage).mockClear()
  expect(onMessage({ type: 'visits-viewer' }, { id: 'test' }, respond)).toBe(
    true,
  )
  expect(window.postMessage).toHaveBeenCalledWith(
    { channel: MEDIA_CAPTURE_CHANNEL, type: 'request-viewer' },
    location.origin,
  )
  expect(respond).not.toHaveBeenCalled()
  sendViewer(reader)
  expect(respond).toHaveBeenCalledWith(
    expect.objectContaining({
      viewerId: reader.viewerId,
      handle: reader.handle,
      source: 'home',
    }),
  )

  sendViewer(other)
  respond.mockClear()
  onMessage({ type: 'visits-viewer' }, { id: 'test' }, respond)
  vi.advanceTimersByTime(1000)
  expect(respond).toHaveBeenCalledWith(null)
})

test.each(['legacy', 'batch'])(
  'records a streamed %s viewer only while the live profile navigation confirms it',
  async format => {
    let embeddedViewer: ReturnType<typeof findGraphqlViewer>
    const { article, records, scan, sendViewer, other } = createHistoryPage(
      false,
      () => embeddedViewer,
    )
    const visited = { rest_id: '92', core: { screen_name: 'other' } }
    const reader = { rest_id: '91', core: { screen_name: 'reader' } }

    for (const data of [
      { user_result_by_screen_name: { result: visited } },
      {
        viewer: {
          [format === 'batch' ? 'user_results' : 'user_result']: {
            result: reader,
          },
        },
      },
    ]) {
      const script =
        format === 'batch'
          ? JSON.stringify([{ kind: 1, result: { kind: 0, value: { data } } }])
          : `result:$R[1]={kind:0,value:${JSON.stringify(JSON.stringify({ data }))}}`

      extractEmbeddedPosts(script, payload => {
        embeddedViewer ??= findGraphqlViewer(payload)
      })
      scan()
      await vi.advanceTimersByTimeAsync(1500)
      expect(records()).toHaveLength('viewer' in data ? 1 : 0)
    }

    expect(records()[0]).toMatchObject({ viewerId: '91', postId: '101' })
    sendViewer(other)
    article.id = '102'
    scan()
    await vi.advanceTimersByTimeAsync(1500)
    expect(records()).toHaveLength(1)
  },
)

test('updates the palette on sign-out and account switches even with history disabled', async () => {
  const { listeners, nav, reader, other, scan } = createHistoryPage()

  await vi.advanceTimersByTimeAsync(0)
  expect(listeners.onViewer).toHaveBeenLastCalledWith(reader.viewerId)
  expect(listeners.onHistoryViewer).toHaveBeenLastCalledWith(
    reader.viewerId,
    reader.paused,
  )
  other.enabled = false
  nav.dataset.userId = other.viewerId
  scan()
  await vi.advanceTimersByTimeAsync(0)
  expect(listeners.onViewer).toHaveBeenLastCalledWith(other.viewerId)
  expect(listeners.onHistoryViewer).toHaveBeenLastCalledWith()
  nav.dataset.userId = '999'
  scan()
  expect(listeners.onViewer).toHaveBeenLastCalledWith(undefined)
})
