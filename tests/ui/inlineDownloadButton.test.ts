import { beforeEach, expect, test, vi } from 'vitest'
import * as vue from 'vue'
import { MEDIA_KINDS } from '~/constants/media'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { MEDIA_CAPTURE_CHANNEL } from '../../constants/video'
import InlineDownloadButton from '../../entrypoints/content/InlineDownloadButton.vue'
import { createPageMedia } from '../../entrypoints/content/pageMedia'
import { useDownloadSubmission } from '../../features/downloads'
import { normalizePreferences } from '../../features/preferences/utils/preferences'
import { normalizePostBarPreferences } from '../../schemas/preference/postBar'
import { createContentScriptContext } from '../helpers/contentScript'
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
vi.mock('../../composables/useOverlayTarget', () => ({
  provideOverlayTarget: vi.fn(),
}))
vi.mock('../../components/ui/button', () => ({
  Button: {},
}))
vi.mock('../../features/preferences', async () => ({
  ...(await import('../../features/preferences/utils/postBarLayout')),
  PostBarSettings: {},
  useDownloadPreferences() {
    return {
      preferences: vue.shallowRef(normalizePreferences({})),
      isReady: vue.shallowRef(true),
      preferenceError: vue.shallowRef(''),
    }
  },
  usePostBarPreferences() {
    return {
      postBar: vue.shallowRef(normalizePostBarPreferences({})),
    }
  },
}))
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
vi.mock('../../features/downloads', () => ({
  DuplicateDownloadNotice: {},
  useDownloadSubmission: vi.fn(),
}))

beforeEach(() => {
  stubGlobals({ computed: vue.computed, watch: vue.watch })
})

interface BarGroup {
  action: string
  run: (event: typeof trustedClick) => void
  options?: { run: (event: typeof trustedClick) => void }
}
interface InlineButtonState {
  postBar: vue.ShallowRef<ReturnType<typeof normalizePostBarPreferences>>
  preferences: vue.ShallowRef<ReturnType<typeof normalizePreferences>>
  measurements: vue.ShallowRef<{
    available: number
    labels: Map<string, number>
  }>
  visibleGroups: vue.ComputedRef<BarGroup[]>
  overflow: vue.ComputedRef<BarGroup[]>
  quickLabel: vue.ComputedRef<string>
  handleQuickDownload: (event: Pick<MouseEvent, 'isTrusted'>) => Promise<void>
  confirmDuplicate: (event: Pick<MouseEvent, 'isTrusted'>) => Promise<void>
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
const trustedClick = { isTrusted: true }

/**
 * Runs the actual inline component setup with controlled download responses.
 *
 * @param value - Captured post or reactive lookup supplied to the component fixture.
 */
function createButton(
  value: vue.MaybeRefOrGetter<MediaPost | undefined> = post,
  actions: Record<string, unknown> = {},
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
      for (const item of Array.isArray(request) ? request : [request]) {
        calls.push({ request: item, force })
      }

      return true
    },
  })
  const state = scope.run(() =>
    setupComponent<{ post?: MediaPost }, InlineButtonState>(
      InlineDownloadButton,
      {
        ...actions,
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
  const { ctx, sendMessage } = createContentScriptContext()
  const pageMedia = createPageMedia(ctx)

  function capture(id: string) {
    sendMessage({
      channel: MEDIA_CAPTURE_CHANNEL,
      type: 'post',
      post: { ...post, id },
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
  expect(button.state.quickLabel.value).toBe('download.video')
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

test('the primary action queues all videos without opening the panel', async ({
  onTestFinished,
}) => {
  const button = createButton({
    ...post,
    media: [...post.media, ...post.media],
  })

  onTestFinished(() => button.scope.stop())
  await button.state.handleQuickDownload(trustedClick)
  expect(button.calls).toHaveLength(2)
  expect(button.events).toStrictEqual([])
})

test('untrusted or pending quick-download clicks do not queue or open anything', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  await button.state.handleQuickDownload({ isTrusted: false })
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
      {
        kind: MEDIA_KINDS.photo,
        id: '1234',
        imageUrl,
        hasHls: false,
        variants: [],
      },
    ],
  })

  onTestFinished(() => button.scope.stop())
  expect(button.state.quickLabel.value).toBe('image.download')
  await button.state.handleQuickDownload(trustedClick)
  expect(button.calls).toMatchObject([
    {
      request: {
        type: 'download-image',
        kind: MEDIA_KINDS.photo,
        url: imageUrl,
      },
    },
  ])
})

test('keeps menu-only actions in user order, dispatches distinct AI tasks and moves both copy controls together', async ({
  onTestFinished,
}) => {
  const openAssistant = vi.fn()
  const shareLink = vi.fn()
  const toggleRead = vi.fn()
  const { state, scope } = createButton(post, {
    openAssistant,
    shareLink,
    toggleRead,
    isRead: false,
  })

  onTestFinished(() => scope.stop())
  state.postBar.value = normalizePostBarPreferences({
    [ASSISTANT_MODES.translate]: 'menu',
    readStatus: true,
    linkFormat: 'markdown',
  })
  state.measurements.value = { available: 500, labels: new Map() }
  expect(state.visibleGroups.value.map(item => item.action)).toEqual([
    'copyLink',
    ASSISTANT_MODES.summary,
    'readStatus',
  ])
  expect(state.overflow.value.map(item => item.action)).toEqual([
    ASSISTANT_MODES.translate,
  ])
  state.overflow.value[0]!.run(trustedClick)
  state.visibleGroups.value[1]!.run(trustedClick)
  expect(openAssistant.mock.calls).toEqual([
    [trustedClick, ASSISTANT_MODES.translate],
    [trustedClick, ASSISTANT_MODES.summary],
  ])
  state.visibleGroups.value[2]!.run(trustedClick)
  expect(toggleRead).toHaveBeenCalledWith(trustedClick)
  state.measurements.value = { available: 40, labels: new Map() }
  expect(state.overflow.value.map(item => item.action)).toEqual([
    'copyLink',
    ASSISTANT_MODES.translate,
    ASSISTANT_MODES.summary,
    'readStatus',
  ])
  const copy = state.overflow.value[0]!

  await copy.run(trustedClick)
  copy.options!.run(trustedClick)
  expect(shareLink.mock.calls).toEqual([
    [trustedClick, 'markdown'],
    [trustedClick],
  ])
})

test('toolbox mode keeps all available actions and options in one ordered menu even on wide posts', ({
  onTestFinished,
}) => {
  const { state, scope } = createButton(post, {
    toolboxOnly: true,
    canDownload: true,
    read: vi.fn(),
    shareCard: vi.fn(),
    shareLink: vi.fn(),
  })

  onTestFinished(() => scope.stop())
  state.postBar.value = normalizePostBarPreferences({
    order: ['reader', 'download'],
    reader: 'menu',
    shareCard: false,
  })
  state.measurements.value = { available: 900, labels: new Map() }
  expect(state.visibleGroups.value).toEqual([])
  expect(state.overflow.value.map(item => item.action)).toEqual([
    'reader',
    'download',
    'copyLink',
  ])
  expect(state.overflow.value[1]?.options).toBeDefined()
  expect(state.overflow.value[2]?.options).toBeDefined()
})
