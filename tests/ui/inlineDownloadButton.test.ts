import { beforeEach, expect, test, vi } from 'vitest'
import * as vue from 'vue'
import InlineDownloadButton from '../../components/video/InlineDownloadButton.vue'
import { useVideoDownload } from '../../composables/useVideoDownload'
import { VIDEO_CHANNEL } from '../../constants/video'
import { createPageVideos } from '../../entrypoints/content/pageVideos'
import { normalizePreferences } from '../../utils/download/preferences'
import { stubGlobals } from '../helpers/globals'
import { setupComponent } from '../helpers/vueComponent'
import type { DownloadRequest, VideoPost } from '../../types/video'

vi.mock('vue', async importOriginal => ({
  ...(await importOriginal<typeof vue>()),
  useSSRContext() {
    return {
      modules: new Set(),
    }
  },
}))
vi.mock('../../components/shared/IconButton.vue', () => ({
  default: {},
}))
vi.mock('../../components/video/DuplicateDownloadNotice.vue', () => ({
  default: {},
}))
vi.mock('../../components/ui/button', () => ({
  Button: {},
}))
vi.mock('../../composables/useDownloadPreferences', () => ({
  useDownloadPreferences() {
    return {
      preferences: vue.shallowRef(normalizePreferences({})),
      isReady: vue.shallowRef(true),
      preferenceError: vue.shallowRef(''),
    }
  },
}))
vi.mock('../../composables/usePageTheme', () => ({
  usePageTheme: () => vue.shallowRef('light'),
}))
vi.mock('../../composables/useTheme', () => ({
  useTheme() {
    return {
      themeStyle: vue.shallowRef({}),
    }
  },
}))
vi.mock('../../composables/useVideoDownload', () => ({
  useVideoDownload: vi.fn(),
}))

beforeEach(() => {
  stubGlobals({ computed: vue.computed, watch: vue.watch })
})

interface InlineButtonState {
  quickLabel: vue.ComputedRef<string>
  handleQuick: (event: MouseEvent) => Promise<void>
  confirmDuplicate: (event: MouseEvent) => Promise<void>
}

/**
 * Captured single-video post used to drive the inline download control.
 */
const post: VideoPost = {
  id: '123',
  text: 'A video',
  media: [
    {
      id: 'video-1',
      hasHls: false,
      variants: [
        {
          url: 'https://video.twimg.com/video.mp4',
          bitrate: 1000,
          width: 1280,
          height: 720,
        },
      ],
    },
  ],
}
/**
 * Event fixture that passes the component's trusted-click check.
 */
const click: Partial<MouseEvent> = { isTrusted: true }
/**
 * Trusted-click fixture passed to component handlers typed for native mouse events.
 */
const trustedClick = click as MouseEvent

/**
 * Runs the actual inline component setup with controlled download responses.
 *
 * @param value - Captured post or reactive lookup supplied to the component fixture.
 */
function createButton(
  value: vue.MaybeRefOrGetter<VideoPost | undefined> = post,
) {
  const calls: { request: DownloadRequest; force?: boolean }[] = []
  const events: string[] = []
  const duplicateRequest = vue.shallowRef<DownloadRequest>()
  const isPending = vue.shallowRef(false)
  const scope = vue.effectScope()

  vi.mocked(useVideoDownload).mockReturnValue({
    isPending,
    duplicateRequest,
    message: vue.shallowRef(''),
    hasError: vue.shallowRef(false),
    async download(request: DownloadRequest, force?: boolean) {
      calls.push({ request, force })

      return true
    },
  })
  const state = scope.run(() =>
    setupComponent<{ post?: VideoPost }, InlineButtonState>(
      InlineDownloadButton,
      {
        get post() {
          return vue.toValue(value)
        },
      },
      event => events.push(event),
    ),
  )

  expect.assert(state)

  return {
    state,
    scope,
    calls,
    events,
    duplicateRequest,
    isPending,
  }
}

test('a visible post offers download as soon as its MP4 is captured', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  let receive: (event: Partial<MessageEvent<unknown>>) => void = () => {}
  const queryArticles = vi.fn(() =>
    [post.id, '456'].map(id => ({
      querySelector() {
        return {
          href: `https://x.com/author/status/${id}/analytics`,
        }
      },
      querySelectorAll: () => [],
    })),
  )

  stubGlobals({
    location: new URL('https://x.com/home'),
    window: { postMessage() {}, setTimeout, clearTimeout },
    document: { querySelectorAll: queryArticles },
  })
  const videos = createPageVideos({
    isInvalid: false,
    onInvalidated() {},
    addEventListener(_target: unknown, type: string, listener: typeof receive) {
      if (type === 'message') {
        receive = listener
      }
    },
  } as unknown as Parameters<typeof createPageVideos>[0])

  function capture(id: string) {
    receive({
      origin: location.origin,
      source: window,
      data: { channel: VIDEO_CHANNEL, type: 'post', post: { ...post, id } },
    })
  }

  videos.scan()
  const button = createButton(() =>
    videos.snapshot.value.posts.find(item => item.id === post.id),
  )

  onTestFinished(() => button.scope.stop())
  capture('789')
  expect(videos.snapshot.value.posts).toEqual([])
  capture('456')
  expect(button.state.quickLabel.value).toBe('page.detect')
  capture(post.id)
  await vue.nextTick()
  expect(button.state.quickLabel.value).toBe('download.label')
  expect(videos.snapshot.value.posts.map(item => item.id)).toEqual([
    post.id,
    '456',
  ])
  expect(queryArticles).toHaveBeenCalledTimes(1)
  await button.state.handleQuick(trustedClick)
  expect(button.calls[0]?.request.url).toBe(post.media[0]?.variants[0]?.url)
})

test('a successful quick download queues the video without opening the panel', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  await button.state.handleQuick(trustedClick)
  expect(button.calls.length).toBe(1)
  expect(button.calls[0]?.request.url).toBe(post.media[0]?.variants[0]?.url)
  expect(button.calls[0]?.request.postId).toBe(post.id)
  expect(button.events).toStrictEqual([])
})

test('confirming a duplicate queues a forced download without opening the panel', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  const request: DownloadRequest = {
    type: 'download-video',
    postId: post.id,
    mediaIndex: 1,
    url: 'https://video.twimg.com/video.mp4',
  }

  button.duplicateRequest.value = request
  await button.state.confirmDuplicate(trustedClick)
  expect(button.calls).toStrictEqual([{ request, force: true }])
  expect(button.events).toStrictEqual([])
})

test('quick download still opens selection when a post has multiple videos', async ({
  onTestFinished,
}) => {
  const button = createButton({
    ...post,
    media: [...post.media, ...post.media],
  })

  onTestFinished(() => button.scope.stop())
  await button.state.handleQuick(trustedClick)
  expect(button.calls).toStrictEqual([])
  expect(button.events).toStrictEqual(['open'])
})

test('untrusted or pending quick-download clicks do not queue or open anything', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  await button.state.handleQuick({ isTrusted: false } as MouseEvent)
  button.isPending.value = true
  await button.state.handleQuick(trustedClick)
  expect(button.calls).toStrictEqual([])
  expect(button.events).toStrictEqual([])
})
