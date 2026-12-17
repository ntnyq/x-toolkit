import { afterEach, expect, test, vi } from 'vitest'
import { observeBrowsingHistory } from '~/entrypoints/content/browsingHistory'
import { observeManualPlayback } from '~/entrypoints/content/manualPlayback'
import type { ContentScriptContext } from '#imports'
import type { createPageMedia } from '~/entrypoints/content/pageMedia'
import type { HistoryRequest } from '~/schemas/browsing-history/messages'

const mock = vi.hoisted(() => ({
  addListener: vi.fn(),
  sendMessage: vi.fn(async (request: HistoryRequest) =>
    request.type === 'visits-scope'
      ? {
          viewerId: request.viewerId,
          handle: 'reader',
          revision: 1,
          enabled: true,
          days: 30,
          paused: false,
          playback: false,
          excerpts: true,
        }
      : true,
  ),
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
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('restarts foreground dwell for reused nodes, focus and viewer changes, and skips promoted or quoted posts', async () => {
  vi.useFakeTimers()
  const events = new Map<string, () => void>()
  let invalidate = () => {}
  let scan = () => {}
  let focused = true
  const nav = {
    dataset: { userId: '91' },
    getAttribute: () => '/reader',
    querySelector: () => null,
  }

  vi.stubGlobal('document', {
    querySelector: () => nav,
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
    isConnected: true,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect() {
      return {
        top: 0,
        bottom: 250,
        left: 0,
        right: 400,
        width: 400,
        height: 250,
      }
    },
  }
  const ctx = {
    addEventListener(_: unknown, type: string, fn: () => void) {
      return events.set(type, fn)
    },
    onInvalidated(fn: () => void) {
      invalidate = fn
    },
  } as unknown as ContentScriptContext
  const posts: unknown[] = []
  let entryId: string | undefined
  const page = {
    snapshot: { value: { posts } },
    resolveArticleEntryId: () => entryId ?? article.id,
    observe(callback: (nodes: unknown[]) => void) {
      scan = () =>
        callback([
          article,
          { ...article, id: '800', quote: true },
          { ...article, id: '801', querySelector: () => true },
        ])
      scan()

      return vi.fn()
    },
  } as unknown as ReturnType<typeof createPageMedia>
  const records = () =>
    mock.sendMessage.mock.calls.flatMap(([request]) =>
      request.type === 'visits-record' ? [request.event] : [],
    )

  const open = vi.fn()

  observeBrowsingHistory(ctx, page, open)
  await vi.advanceTimersByTimeAsync(1499)
  article.id = '102'
  scan()
  await vi.advanceTimersByTimeAsync(1000)
  focused = false
  events.get('blur')?.()
  await vi.advanceTimersByTimeAsync(1800)
  focused = true
  events.get('focus')?.()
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
  posts.push({ id: '104', media: [{ id: '3_42', kind: 'photo' }] })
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
      media: [{ id: '42', kind: 'photo' }],
    },
  ])
  const focus = mock.addListener.mock.lastCall?.[0]
  const command = {
    type: 'visits-focus',
    viewerId: '92',
    postId: '104',
    expires: Date.now() + 5000,
    media: [
      { kind: 'photo', id: '21' },
      { kind: 'photo', id: '42' },
    ],
    completed: [1, 2],
  }

  focus(command, { id: 'test' }, vi.fn())
  expect(open).toHaveBeenCalledWith('104', [1])
  focus({ ...command, media: [{ kind: 'photo' }] }, { id: 'test' }, vi.fn())
  expect(open).toHaveBeenLastCalledWith('104', [])
  article.id = '105'
  entryId = 'broadcast-abc'
  posts.push({ id: entryId, broadcastId: 'abc', media: [] })
  vi.stubGlobal('location', new URL('https://x.com/home'))
  scan()
  await vi.advanceTimersByTimeAsync(1500)
  expect(records()[3]).toMatchObject({
    postId: '105',
    media: [{ kind: 'replay' }],
  })
  article.id = '106'
  scan()
  invalidate()
  await vi.advanceTimersByTimeAsync(1500)
  expect(records()).toHaveLength(4)
})

test('only explicit play gestures can credit later playback', () => {
  vi.useFakeTimers()
  const listeners = new Map<string, (event: unknown) => void>()
  const ctx = {
    addEventListener(
      _: unknown,
      type: string,
      listener: (event: unknown) => void,
    ) {
      listeners.set(type, listener)
    },
  } as unknown as ContentScriptContext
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
  vi.stubGlobal('Element', Control)
  vi.stubGlobal('HTMLVideoElement', Video)
  observeManualPlayback(ctx, () => record)

  function play(target?: Control, key?: string) {
    video.paused = true
    video.currentTime = 0

    if (target) {
      listeners.get(key ? 'keydown' : 'click')?.({
        target,
        isTrusted: true,
        ...(key ? { key } : {}),
      })
    }

    vi.advanceTimersByTime(800)
    video.paused = false

    for (let i = 1; i <= 4; i++) {
      video.currentTime = i
      vi.advanceTimersByTime(1000)
      listeners.get('timeupdate')?.({ type: 'timeupdate', target: video })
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
  expect(record).toHaveBeenCalledTimes(2)
})
