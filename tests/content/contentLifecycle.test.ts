import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root'
import { MEDIA_CAPTURE_CHANNEL } from '../../constants/video'
import { resolveArticlePostId } from '../../entrypoints/content/articleMedia'
import { createPageMedia } from '../../entrypoints/content/pageMedia'
import { createDisposableShadowRootUi } from '../../entrypoints/content/shadowUi'
import { stubGlobals } from '../helpers/globals'

vi.mock('wxt/utils/content-script-ui/shadow-root', () => ({
  createShadowRootUi: vi.fn(),
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
})

test('skips unrelated timestamps and malformed media links when locating a post', () => {
  const timestamp = (href: string) => ({
    closest: (selector: string) => (selector === 'a[href]' ? { href } : null),
  })
  const timestamps = [
    timestamp('https://x.com/home'),
    timestamp('https://x.com/author/status/123'),
  ]
  const links = [
    { href: 'https://[invalid/status/999/video/1' },
    { href: 'https://x.com/author/status/456/video/1' },
  ]
  const article = {
    querySelector: () => null,
    querySelectorAll(selector: string) {
      return selector === 'time' ? timestamps : links
    },
  } as unknown as Element

  expect(resolveArticlePostId(article)).toBe('123')
  timestamps.pop()
  expect(resolveArticlePostId(article)).toBe('456')
})

test('resolves the timeline button target from a role="link" timestamp without analytics', () => {
  const { pageMedia } = createPageHarness()
  const permalink = {
    href: 'https://x.com/author/status/123',
    parentElement: { closest: () => null },
  }
  const time = {
    closest(selector: string) {
      return selector === 'a[href]' || selector.includes('[role="link"]')
        ? permalink
        : null
    },
  }
  const article = {
    querySelector: () => null,
    querySelectorAll(selector: string) {
      if (selector === 'time') {
        return [time]
      }

      return selector === 'a[href*="/status/"]' ? [permalink] : []
    },
  } as unknown as Element

  expect(pageMedia.resolveArticleEntryId(article)).toBe('123')
})

test('finds a GIF on a timeline with a plain timestamp link and no analytics or time element', () => {
  const { pageMedia } = createPageHarness()
  const permalink = {
    id: '_R_9jlk_-time',
    href: 'https://x.com/author/status/123',
    parentElement: { closest: () => null },
  }
  const video = {
    src: 'https://video.twimg.com/tweet_video/sample.mp4',
    poster: 'https://pbs.twimg.com/tweet_video_thumb/sample.jpg',
    closest: () => null,
    querySelectorAll: () => [],
  }
  const article = {
    querySelector: () => null,
    querySelectorAll(selector: string) {
      if (selector === 'video') {
        return [video]
      }

      return selector === 'a[href*="/status/"]' ? [permalink] : []
    },
  } as unknown as Element

  vi.spyOn(document, 'querySelectorAll').mockReturnValue([
    article,
  ] as unknown as NodeListOf<Element>)
  pageMedia.scan()
  expect(pageMedia.resolveArticleEntryId(article)).toBe('123')
  expect(pageMedia.snapshot.value.posts).toMatchObject([
    { id: '123', media: [{ kind: 'animated_gif' }] },
  ])

  permalink.id = ''
  expect(pageMedia.resolveArticleEntryId(article)).toBeUndefined()
})

test('uses the timeline wrapper permalink only outside embedded posts', () => {
  createPageHarness()
  let quoted = false
  const wrapper = {
    dataset: { href: '/author/status/123' },
    closest: () => (quoted ? {} : null),
    matches: (selector: string) => selector.includes('[data-href]'),
  }
  const article = {
    parentElement: wrapper,
    querySelector: () => null,
    querySelectorAll: () => [],
  } as unknown as Element

  expect(resolveArticlePostId(article)).toBe('123')
  quoted = true
  expect(resolveArticlePostId(article)).toBeUndefined()
  quoted = false
  wrapper.dataset.href = '//example.org/author/status/456'
  expect(resolveArticlePostId(article)).toBeUndefined()
})

test('ignores timestamps and media permalinks inside a quoted post', () => {
  const wrapper = {}
  const permalink = {
    id: '_R_quoted_-time',
    href: 'https://x.com/quoted/status/456',
    parentElement: { closest: () => wrapper },
  }
  const time = {
    closest(selector: string) {
      return selector === 'a[href]' ? permalink : wrapper
    },
  }
  const article = {
    querySelector: () => null,
    querySelectorAll(selector: string) {
      return selector === 'time' ? [time] : [permalink]
    },
  } as unknown as Element

  expect(resolveArticlePostId(article)).toBeUndefined()
  permalink.href += '/video/1'
  expect(resolveArticlePostId(article)).toBeUndefined()
})

test('uses the current permalink on public post pages without a timestamp element', () => {
  const link = {
    href: 'https://x.com/FloodSocial/status/870042717589340160',
    closest: () => link,
    parentElement: { closest: () => null },
  }
  const article = {
    querySelector: () => null,
    querySelectorAll(selector: string) {
      return selector.includes('aria-current') ? [link] : []
    },
  } as unknown as Element

  expect(resolveArticlePostId(article, '870042717589340160')).toBe(
    '870042717589340160',
  )
  expect(resolveArticlePostId(article, '123')).toBeUndefined()
  expect(resolveArticlePostId(article)).toBeUndefined()
})

/**
 * Creates a controllable WXT context with observable timers and invalidation callbacks.
 *
 * @returns The mock context, tracked resources, and helpers for timer execution and teardown.
 */
function createContext() {
  const invalidationCallbacks = new Set<() => void>()
  let receive: (event: Partial<MessageEvent<unknown>>) => void = () => {}
  const ctx = {
    isInvalid: false,
    /**
     * Exposes the inverse of the simulated context's invalidation flag.
     *
     * @returns Whether the mock context can still schedule work.
     */
    get isValid(): boolean {
      return !ctx.isInvalid
    },
    options: { cssInjectionMode: 'ui' },
    /**
     * Tracks a teardown callback and exposes its unregister operation.
     *
     * @param callback - Cleanup registered by the code under test.
     * @returns A function that removes the callback from the tracked set.
     */
    onInvalidated(callback: () => void) {
      invalidationCallbacks.add(callback)

      return () => invalidationCallbacks.delete(callback)
    },
    /**
     * Accepts page event registration without installing real DOM listeners.
     */
    addEventListener(_target: unknown, type: string, listener: typeof receive) {
      if (type === 'message') {
        receive = listener
      }
    },
    /**
     * Schedules a timer with the per-timer invalidation behavior of the WXT fixture.
     *
     * @param callback - Work to execute when the fixture flushes timers.
     * @param delay - Milliseconds to delay the callback.
     * @returns The fake timer identifier.
     */
    setTimeout(callback: () => void, delay: number) {
      const id = setTimeout(callback, delay)

      ctx.onInvalidated(() => clearTimeout(id))

      return id
    },
  }

  /**
   * Marks the simulated context invalid and invokes its registered cleanup callbacks.
   */
  function invalidate() {
    ctx.isInvalid = true

    for (const callback of invalidationCallbacks) {
      callback()
    }
  }

  return {
    ctx,
    capture(post: unknown) {
      receive({
        origin: location.origin,
        source: window,
        data: { channel: MEDIA_CAPTURE_CHANNEL, type: 'post', post },
      })
    },
    invalidationCallbacks,
    invalidate,
  }
}

/**
 * Creates an isolated page harness for testing content-script capture and scans.
 *
 * @param href - Initial X route exposed by the simulated location.
 * @param metadata - Values supplied by the stubbed document metadata lookup.
 * @returns The page script and controls for driving its lifecycle in tests.
 */
function createPageHarness(
  href = 'https://x.com/home',
  metadata = new Map<string, string>(),
) {
  const harness = createContext()

  type Mutation = { target: { nodeName: string } }

  /**
   * Provides an inert mutation callback until the observer fixture is constructed.
   */
  let mutationCallback = (_records: Mutation[]) => {}
  let disconnected = false
  const location = new URL(href)
  const observe = vi.fn()
  const disconnect = vi.fn()
  let deliver = (_names: string[]) => {}

  stubGlobals({
    window: {
      /**
       * Accepts capture replay messages without dispatching them in the DOM fixture.
       */
      postMessage() {},
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (callback: () => void) => setTimeout(callback, 16),
      cancelAnimationFrame: clearTimeout,
      PerformanceObserver: class {
        constructor(
          callback: (list: { getEntries: () => { name: string }[] }) => void,
        ) {
          deliver = names =>
            callback({
              getEntries() {
                return names.map(name => ({
                  name,
                }))
              },
            })
        }
        observe = observe
        disconnect = disconnect
      },
    },
    document: {
      body: {},
      head: {
        querySelector(selector: string) {
          const content = metadata.get(selector)

          return content === undefined ? null : { content }
        },
      },
      /**
       * Simulates a page with no timeline articles or video elements.
       *
       * @returns An empty element list.
       */
      querySelectorAll: () => [],
    },
    location,
    MutationObserver: class {
      /**
       * Captures the mutation observer callback for explicit test delivery.
       *
       * @param callback - Scan scheduler registered by the page-video controller.
       */
      constructor(callback: (records: Mutation[]) => void) {
        mutationCallback = callback
      }
      /**
       * Accepts observation setup without attaching to a real document.
       */
      observe() {}
      /**
       * Records that the page-video controller disconnected its observer.
       */
      disconnect() {
        disconnected = true
      }
    },
  })
  vi.stubGlobal('self', window)
  const pageMedia = createPageMedia(
    harness.ctx as unknown as Parameters<typeof createPageMedia>[0],
  )

  return {
    ...harness,
    location,
    pageMedia,
    observe,
    disconnect,
    play(...names: string[]) {
      deliver(names)
      vi.runAllTimers()
    },

    mutate: (nodeName = 'DIV') => mutationCallback([{ target: { nodeName } }]),
    isDisconnected: () => disconnected,
  }
}

test('recognizes a GIF with a source credit only inside its own player', () => {
  const permalink = { href: 'https://x.com/author/status/123' }
  const credit = { href: 'https://x.com/source/status/456' }
  const player = { contains: (link: unknown) => link === credit }
  const video = {
    src: 'https://video.twimg.com/tweet_video/sample.mp4',
    poster: 'https://pbs.twimg.com/tweet_video_thumb/sample?format=jpg',
    parentElement: player,
    closest: vi.fn<() => object | null>(() => null),
    querySelectorAll: () => [],
  }
  const article = {
    querySelector: () => null,
    querySelectorAll(selector: string) {
      switch (selector) {
        case 'time':
          return [
            {
              closest: (key: string) => (key === 'a[href]' ? permalink : null),
            },
          ]
        case 'a[href*="/status/"]':
          return [credit, permalink]
        case 'video':
          return [video]
        default:
          return []
      }
    },
  }

  function scan() {
    const { pageMedia } = createPageHarness(permalink.href)

    vi.spyOn(document, 'querySelectorAll').mockReturnValue([
      article,
    ] as unknown as NodeListOf<Element>)
    pageMedia.scan()

    return pageMedia.snapshot.value.posts
  }

  expect(scan()).toMatchObject([
    {
      id: '123',
      media: [{ kind: 'animated_gif', variants: [{ url: video.src }] }],
    },
  ])

  video.closest.mockReturnValue({})
  expect(scan()).toEqual([])
  video.closest.mockReturnValue(null)
  video.parentElement = { contains: () => false }
  expect(scan()).toEqual([])
  video.parentElement = player
  video.poster = 'https://pbs.twimg.com/tweet_video_thumb/other.jpg'
  expect(scan()).toEqual([])
})

test('shows and opens a standalone broadcast replay from the page metadata before playback', () => {
  const id = '2ZBKOYylEAJRgV'
  const playlist =
    'https://prod-fastly-p.video.pscp.tv/replay/master.m3u8?source=example'
  const state = 'meta[name="twitter:string:broadcast_state"]'
  const source = 'meta[property="og:video:secure_url"]'
  const metadata = new Map([
    ['meta[name="twitter:text:broadcast_id"]', id],
    ['meta[name="twitter:text:broadcast_title"]', 'A broadcast replay'],
    ['meta[name="twitter:text:broadcaster_username"]', 'streamer'],
    [state, 'ENDED'],
    [source, playlist],
  ])
  const { location, pageMedia } = createPageHarness(
    `https://x.com/i/broadcasts/${id}`,
    metadata,
  )

  pageMedia.scan()
  const [post] = pageMedia.snapshot.value.posts

  expect.assert(post)
  expect(post.broadcastId).toBe(id)
  expect(post.text).toBe('A broadcast replay')
  expect(post.author).toBe('streamer')
  expect(pageMedia.findVisibleReplay(id)?.playlist).toBe(playlist)

  metadata.set(state, 'RUNNING')
  expect(pageMedia.findVisibleReplay(id)).toBeUndefined()
  expect(pageMedia.snapshot.value.posts.length).toBe(0)

  metadata.set(state, 'ENDED')
  metadata.set(
    source,
    'https://prod-fastly-p.video.pscp.tv.example/replay.m3u8',
  )
  expect(pageMedia.findVisibleReplay(id)).toBeUndefined()
  expect(pageMedia.snapshot.value.posts.length).toBe(0)

  metadata.set('meta[property="og:video:url"]', playlist)
  expect(pageMedia.findVisibleReplay(id)?.playlist).toBe(playlist)

  metadata.set(source, playlist)
  location.href = 'https://x.com/i/broadcasts/DifferentBroadcast'
  expect(pageMedia.findVisibleReplay(id)).toBeUndefined()
  expect(pageMedia.snapshot.value.posts.length).toBe(0)
})

test('video source changes share one frame and take priority over a pending scan', () => {
  const harness = createPageHarness()
  const scan = vi.fn()
  const video = {
    src: '',
    closest: () => null,
    querySelectorAll: () => [],
  }
  const article = {
    querySelector() {
      return {
        href: 'https://x.com/author/status/123/analytics',
      }
    },
    querySelectorAll(selector: string) {
      return selector === 'video' ? [video] : []
    },
  }

  vi.spyOn(document, 'querySelectorAll').mockReturnValue([
    article,
  ] as unknown as NodeListOf<Element>)
  harness.pageMedia.observe(scan)
  expect(harness.pageMedia.snapshot.value.posts).toEqual([])
  harness.mutate()
  video.src = 'https://video.twimg.com/sample.mp4'
  harness.mutate('VIDEO')
  harness.mutate('SOURCE')
  vi.advanceTimersByTime(16)
  expect(
    harness.pageMedia.snapshot.value.posts[0]?.media[0]?.variants[0]?.url,
  ).toBe(video.src)
  vi.runAllTimers()
  expect(scan).toHaveBeenCalledTimes(2)

  harness.mutate('VIDEO')
  harness.invalidate()
  expect(vi.getTimerCount()).toBe(0)
})

test('repeated scans keep cleanup bounded and cancel pending work on invalidation', () => {
  const harness = createPageHarness()
  const { pageMedia } = harness
  let scans = 0

  pageMedia.observe(() => scans++)
  expect(vi.getTimerCount(), 'initial scan cancels the replay timer').toBe(0)
  const initialCallbacks = harness.invalidationCallbacks.size

  for (let index = 0; index < 100; index++) {
    harness.mutate()
    harness.mutate()
    expect(vi.getTimerCount()).toBe(1)
    vi.runOnlyPendingTimers()
  }

  expect(scans).toBe(101)
  expect(harness.invalidationCallbacks.size).toBe(initialCallbacks)

  harness.mutate()
  pageMedia.scan()
  expect(vi.getTimerCount(), 'manual scan cancels queued work').toBe(0)
  harness.mutate()
  harness.invalidate()
  expect(vi.getTimerCount()).toBe(0)
  expect(harness.isDisconnected()).toBe(true)
  vi.runOnlyPendingTimers()
  harness.mutate()
  pageMedia.scan()
  expect(vi.getTimerCount()).toBe(0)
  expect(scans).toBe(102)
})

test('removed shadow UIs release callbacks while live UIs still invalidate', async () => {
  const harness = createContext()
  let removals = 0
  let shouldFail = false

  vi.mocked(createShadowRootUi).mockImplementation(async (ctx, options) => {
    expect(ctx.options?.cssInjectionMode).toBe('ui')
    const remove = () => options.onRemove?.(undefined)

    ctx.onInvalidated(remove)

    if (shouldFail) {
      throw new Error('UI creation failed')
    }

    const ui = { remove }

    return ui as Awaited<ReturnType<typeof createShadowRootUi>>
  })
  /**
   * Creates a disposable UI whose teardown increments the test's removal counter.
   *
   * @returns A promise resolving to the disposable mock UI.
   * @throws When the configured mock factory fails.
   */
  const createUi = () =>
    createDisposableShadowRootUi(
      harness.ctx as unknown as Parameters<
        typeof createDisposableShadowRootUi
      >[0],
      {
        name: 'test-shadow-ui',
        position: 'inline',
        onMount: () => undefined,
        /**
         * Counts UI removals observed by the fixture.
         *
         * @returns The removal count before this callback increments it.
         */
        onRemove: () => removals++,
      },
    )

  for (let index = 0; index < 100; index++) {
    const ui = await createUi()

    expect(harness.invalidationCallbacks.size).toBe(1)
    ui.remove()
    expect(harness.invalidationCallbacks.size).toBe(0)
  }

  expect(removals).toBe(100)

  shouldFail = true
  await expect(createUi()).rejects.toThrow(/UI creation failed/)
  expect(harness.invalidationCallbacks.size).toBe(0)
  shouldFail = false
  await createUi()
  await createUi()
  harness.invalidate()
  expect(removals).toBe(102)
  expect(harness.invalidationCallbacks.size).toBe(0)
})

test('reads the original photo from its own permalink and skips quotes and other posts', () => {
  const { pageMedia } = createPageHarness('https://x.com/author/status/123')

  function photo(id: string, name: string, quote = false) {
    const image = {
      currentSrc: `https://pbs.twimg.com/media/${name}?format=jpg&name=small`,
    }

    return {
      href: `https://x.com/author/status/${id}/photo/1`,
      parentElement: { closest: () => (quote ? {} : null) },
      querySelector: () => image,
    }
  }

  const article = {
    querySelector() {
      return {
        href: 'https://x.com/author/status/123/analytics',
      }
    },
    querySelectorAll(selector: string) {
      return selector === 'a[href*="/photo/"]'
        ? [
            photo('123', 'own'),
            {
              ...photo('123', 'second'),
              href: 'https://x.com/author/status/123/photo/2',
              querySelector: () => null,
              previousElementSibling: {
                querySelector() {
                  return {
                    src: 'https://pbs.twimg.com/media/second?format=png&name=small',
                  }
                },
              },
            },
            photo('456', 'other'),
            photo('123', 'quote', true),
          ]
        : []
    },
  }

  vi.spyOn(document, 'querySelectorAll').mockReturnValue([
    article,
  ] as unknown as NodeListOf<Element>)
  pageMedia.scan()
  pageMedia.scan()
  expect(pageMedia.snapshot.value.posts).toMatchObject([
    {
      id: '123',
      media: [
        {
          kind: 'photo',
          imageUrl: 'https://pbs.twimg.com/media/own?format=jpg&name=orig',
        },
        {
          kind: 'photo',
          imageUrl: 'https://pbs.twimg.com/media/second?format=png&name=orig',
        },
      ],
    },
  ])
})

test('only the matching visible video exposes a playlist to the background, including after navigation', () => {
  const { capture, pageMedia, location, invalidate } = createPageHarness(
    'https://x.com/author/status/123',
  )
  const identity = { postId: '123', mediaIndex: 1, mediaId: '13_555' }
  const hlsUrl = 'https://video.twimg.com/master.m3u8?tag=1'
  const video = { id: '13_555', kind: 'video', hlsUrl, sourcePostId: '789' }

  capture({ id: '123', media: [video] })
  expect(pageMedia.findVisibleHlsVideo(identity)).toMatchObject({
    ...identity,
    playlist: hlsUrl,
    sourcePostId: '789',
  })
  expect(pageMedia.snapshot.value.posts[0]?.media[0]).toMatchObject({
    hasHls: true,
  })
  expect(JSON.stringify(pageMedia.snapshot.value)).not.toContain('m3u8')
  expect(
    pageMedia.findVisibleHlsVideo({ ...identity, mediaIndex: 2 }),
  ).toBeUndefined()
  expect(
    pageMedia.findVisibleHlsVideo({ ...identity, mediaId: '556' }),
  ).toBeUndefined()

  location.href = 'https://x.com/home'
  expect(pageMedia.findVisibleHlsVideo(identity)).toBeUndefined()
  location.href = 'https://x.com/author/status/123'
  capture({ id: '123', media: [{ ...video, unavailableReason: '' }] })
  capture({ id: '123', media: [video] })
  expect(pageMedia.findVisibleHlsVideo(identity)).toBeUndefined()
  invalidate()
})

function createPlaybackHarness(withPhoto = false) {
  const href = 'https://x.com/author/status/123'
  const harness = createPageHarness(href)
  const video = {
    src: 'blob:https://x.com/player',
    poster:
      'https://pbs.twimg.com/amplify_video_thumb/456/img/preview?format=jpg&name=medium',
    closest: vi.fn<() => object | null>(() => null),
    querySelectorAll: () => [],
  }
  const players = [video]
  const photo = {
    href: `${href}/photo/1`,
    querySelector() {
      return {
        src: 'https://pbs.twimg.com/media/photo.jpg',
      }
    },
  }
  const article = {
    querySelector: () => null,
    querySelectorAll(selector: string) {
      if (selector === 'video') {
        return players
      }

      if (selector.includes('aria-current')) {
        return [{ href }]
      }

      if (withPhoto && selector.includes('/photo/')) {
        return [photo]
      }

      return []
    },
  }

  vi.spyOn(document, 'querySelectorAll').mockReturnValue([
    article,
  ] as unknown as NodeListOf<Element>)

  return {
    ...harness,
    video,
    players,
  }
}

const master = 'https://video.twimg.com/amplify_video/456/pl/master.m3u8?tag=29'

test('recovers a playing blob video when the initial post response was missed', () => {
  const { pageMedia, play, observe, disconnect, invalidate } =
    createPlaybackHarness()

  play(master)
  const [post] = pageMedia.snapshot.value.posts

  expect(post?.media).toMatchObject([
    { id: '456', kind: 'video', hasHls: true },
  ])
  expect(post?.media[0]).not.toHaveProperty('hlsUrl')
  expect(
    pageMedia.findVisibleHlsVideo({
      postId: '123',
      mediaId: '456',
      mediaIndex: 1,
    })?.playlist,
  ).toBe(master)
  expect(observe).toHaveBeenCalledWith({ type: 'resource', buffered: true })
  invalidate()
  expect(disconnect).toHaveBeenCalledOnce()
})

test('adds a late video to a photo-only post and merges subsequent full metadata', () => {
  const { pageMedia, play, capture } = createPlaybackHarness(true)

  pageMedia.scan()
  expect(pageMedia.snapshot.value.posts[0]?.media).toMatchObject([
    { kind: 'photo' },
  ])
  play(master)
  const [mixed] = pageMedia.snapshot.value.posts

  expect(mixed?.media).toMatchObject([
    { kind: 'photo' },
    { kind: 'video', id: '456' },
  ])
  expect(
    pageMedia.findVisibleHlsVideo({
      postId: '123',
      mediaId: '456',
      mediaIndex: 2,
    })?.playlist,
  ).toBe(master)

  const url =
    'https://video.twimg.com/amplify_video/456/vid/720x1280/source.mp4'

  capture({
    id: '123',
    author: 'author',
    media: [
      {
        id: '234',
        kind: 'photo',
        imageUrl: 'https://pbs.twimg.com/media/photo.jpg',
      },
      { id: '456', kind: 'video', variants: [{ url }] },
    ],
  })
  pageMedia.scan()
  expect(pageMedia.snapshot.value.posts[0]?.media).toMatchObject([
    { kind: 'photo', id: '234' },
    { kind: 'video', id: '456', variants: [{ url }] },
  ])
})

test('ignores other players, quoted videos, unrelated hosts and child playlists', () => {
  const { pageMedia, play, video } = createPlaybackHarness()

  play(
    master.replace('456', '789'),
    master.replace('amplify_video', 'ext_tw_video'),
    master.replace('video.twimg.com', 'video.twimg.com.example'),
    master.replace('pl/master', 'pl/avc1/720x1280/child'),
    master.replace('https:', 'http:'),
  )
  expect(pageMedia.snapshot.value.posts).toEqual([])
  video.closest.mockReturnValue({})
  play(master)
  expect(pageMedia.snapshot.value.posts).toEqual([])
})

test('keeps gallery order when the image and video are first seen together', () => {
  const { pageMedia, play } = createPlaybackHarness(true)

  play(master)
  expect(pageMedia.snapshot.value.posts[0]?.media).toMatchObject([
    { kind: 'photo' },
    { kind: 'video' },
  ])
})

test('recovers videos that start playing separately in the same post', () => {
  const { pageMedia, play, video, players } = createPlaybackHarness()

  players.push({ ...video, poster: video.poster.replace('456', '789') })
  play(master)
  play(master.replace('456', '789'))
  expect(pageMedia.snapshot.value.posts[0]?.media).toMatchObject([
    { id: '456' },
    { id: '789' },
  ])
})

test('does not restore an unavailable video from playback entries', () => {
  const { pageMedia, play, capture } = createPlaybackHarness()

  capture({
    id: '123',
    media: [{ id: '456', kind: 'video', unavailableReason: 'Blocked' }],
  })
  play(master)
  expect(
    pageMedia.findVisibleHlsVideo({
      postId: '123',
      mediaId: '456',
      mediaIndex: 1,
    }),
  ).toBeUndefined()
  expect(pageMedia.snapshot.value.posts[0]?.media).toMatchObject([
    { hasHls: false, unavailableReason: 'Blocked' },
  ])
})

test('skips playlist entries on private message routes', () => {
  const { location, pageMedia, play } = createPlaybackHarness()

  for (const path of ['/messages/123', '/i/chat/123']) {
    location.pathname = path
    play(master)
    location.pathname = '/author/status/123'
    pageMedia.scan()
    expect(pageMedia.snapshot.value.posts).toEqual([])
  }
})
