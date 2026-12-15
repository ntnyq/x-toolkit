import { beforeEach, expect, test, vi } from 'vitest'
import * as vue from 'vue'
import { MEDIA_CAPTURE_CHANNEL } from '../../constants/video'
import InlineDownloadButton from '../../entrypoints/content/InlineDownloadButton.vue'
import { createPageMedia } from '../../entrypoints/content/pageMedia'
import { useDownloadSubmission } from '../../features/downloads/composables'
import { normalizePreferences } from '../../features/preferences/utils/preferences'
import { stubGlobals } from '../helpers/globals'
import { setupComponent } from '../helpers/vueComponent'
import type { DownloadRequest } from '../../features/downloads/types'
import type { MediaPost } from '../../types/video'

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
vi.mock('../../features/downloads/components', () => ({
  DuplicateDownloadNotice: {},
}))
vi.mock('../../components/ui/button', () => ({
  Button: {},
}))
vi.mock(
  '../../features/preferences/composables/useDownloadPreferences',
  () => ({
    useDownloadPreferences() {
      return {
        preferences: vue.shallowRef(normalizePreferences({})),
        isReady: vue.shallowRef(true),
        preferenceError: vue.shallowRef(''),
      }
    },
  }),
)
vi.mock('../../entrypoints/content/usePageTheme', () => ({
  usePageTheme: () => vue.shallowRef('light'),
}))
vi.mock('../../composables/useTheme', () => ({
  useTheme() {
    return {
      themeStyle: vue.shallowRef({}),
    }
  },
}))
vi.mock('../../features/downloads/composables', () => ({
  useDownloadSubmission: vi.fn(),
}))

beforeEach(() => {
  stubGlobals({ computed: vue.computed, watch: vue.watch })
})

interface InlineButtonState {
  quickLabel: vue.ComputedRef<string>
  handleQuickDownload: (event: MouseEvent) => Promise<void>
  confirmDuplicate: (event: MouseEvent) => Promise<void>
}

/**
 * Captured single-video post used to drive the inline download control.
 */
const post: MediaPost = {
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
  value: vue.MaybeRefOrGetter<MediaPost | undefined> = post,
) {
  const calls: { request: DownloadRequest; force?: boolean }[] = []
  const events: string[] = []
  const duplicateRequest = vue.shallowRef<DownloadRequest>()
  const isPending = vue.shallowRef(false)
  const scope = vue.effectScope()

  vi.mocked(useDownloadSubmission).mockReturnValue({
    isPending,
    duplicateRequests: vue.computed(() =>
      duplicateRequest.value ? [duplicateRequest.value] : [],
    ),
    async confirmDuplicates() {
      if (duplicateRequest.value) {
        calls.push({ request: duplicateRequest.value, force: true })
      }

      return true
    },
    dismissDuplicates() {
      duplicateRequest.value = undefined
    },
    message: vue.shallowRef(''),
    requestError: vue.shallowRef(''),
    async submit(
      request: DownloadRequest | DownloadRequest[],
      force?: boolean,
    ) {
      expect.assert(!Array.isArray(request))
      calls.push({ request, force })

      return true
    },
  })
  const state = scope.run(() =>
    setupComponent<{ post?: MediaPost }, InlineButtonState>(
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
  const pageMedia = createPageMedia({
    isInvalid: false,
    onInvalidated() {},
    addEventListener(_target: unknown, type: string, listener: typeof receive) {
      if (type === 'message') {
        receive = listener
      }
    },
  } as unknown as Parameters<typeof createPageMedia>[0])

  function capture(id: string) {
    receive({
      origin: location.origin,
      source: window,
      data: {
        channel: MEDIA_CAPTURE_CHANNEL,
        type: 'post',
        post: { ...post, id },
      },
    })
  }

  pageMedia.scan()
  const button = createButton(() =>
    pageMedia.snapshot.value.posts.find(item => item.id === post.id),
  )

  onTestFinished(() => button.scope.stop())
  capture('789')
  expect(pageMedia.snapshot.value.posts).toEqual([])
  capture('456')
  expect(button.state.quickLabel.value).toBe('page.detect')
  capture(post.id)
  await vue.nextTick()
  expect(button.state.quickLabel.value).toBe('download.label')
  expect(pageMedia.snapshot.value.posts.map(item => item.id)).toEqual([
    post.id,
    '456',
  ])
  expect(queryArticles).toHaveBeenCalledTimes(1)
  await button.state.handleQuickDownload(trustedClick)
  expect(button.calls[0]?.request.url).toBe(post.media[0]?.variants[0]?.url)
})

test('a successful quick download queues the video without opening the panel', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  await button.state.handleQuickDownload(trustedClick)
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
  await button.state.handleQuickDownload(trustedClick)
  expect(button.calls).toStrictEqual([])
  expect(button.events).toStrictEqual(['open'])
})

test('untrusted or pending quick-download clicks do not queue or open anything', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  await button.state.handleQuickDownload({ isTrusted: false } as MouseEvent)
  button.isPending.value = true
  await button.state.handleQuickDownload(trustedClick)
  expect(button.calls).toStrictEqual([])
  expect(button.events).toStrictEqual([])
})

test('quick download sends a single original photo through the image task', async ({
  onTestFinished,
}) => {
  const imageUrl = 'https://pbs.twimg.com/media/photo?format=png&name=orig'
  const button = createButton({
    id: '123',
    text: '',
    media: [
      { kind: 'photo', id: '1234', imageUrl, hasHls: false, variants: [] },
    ],
  })

  onTestFinished(() => button.scope.stop())
  expect(button.state.quickLabel.value).toBe('image.download')
  await button.state.handleQuickDownload(trustedClick)
  expect(button.calls).toMatchObject([
    { request: { type: 'download-image', kind: 'photo', url: imageUrl } },
  ])
})
