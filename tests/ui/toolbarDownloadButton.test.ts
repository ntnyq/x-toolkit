import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as vue from 'vue'
import ToolbarDownloadButton from '../../entrypoints/content/ToolbarDownloadButton.vue'
import { normalizePreferences } from '../../features/preferences/utils/preferences'
import { stubGlobals } from '../helpers/globals'
import { setupComponent } from '../helpers/vueComponent'
import type { DownloadRequest } from '../../features/downloads/types'
import type { MediaPost } from '../../types/video'

const useDownloadSubmission = vi.hoisted(() => vi.fn())

const sendMessage = vi.hoisted(() => vi.fn())
const useDownloadPreferences = vi.hoisted(() => vi.fn())

vi.mock(
  '../../features/preferences/composables/useDownloadPreferences',
  () => ({
    useDownloadPreferences,
  }),
)

vi.mock('#imports', () => ({
  browser: { runtime: { sendMessage } },
}))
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
vi.mock('../../entrypoints/content/usePageTheme', () => ({
  usePageTheme: () => vue.shallowRef('light'),
}))
vi.mock('../../composables/useOverlayTarget', () => ({
  provideOverlayTarget: vi.fn(),
}))
vi.mock('../../composables/useTheme', () => ({
  useTheme() {
    return {
      themeStyle: vue.shallowRef({}),
    }
  },
}))
vi.mock('../../features/downloads/composables', () => ({
  useDownloadSubmission,
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  stubGlobals({
    computed: vue.computed,
    watch: vue.watch,
    useTemplateRef: () => vue.shallowRef(null),
  })
})

afterEach(() => {
  vi.useRealTimers()
})

type ToolbarClick = Pick<MouseEvent, 'detail' | 'isTrusted'>

interface ToolbarButtonState {
  hasNotice: vue.ComputedRef<boolean>
  dismissNotice: () => void
  handleClick: (event: ToolbarClick) => void
  handleDoubleClick: (event: ToolbarClick) => Promise<void>
  confirmDuplicate: (event: ToolbarClick) => Promise<void> | undefined
}

/**
 * Post with multiple renditions used to distinguish quick-download quality from the panel action.
 */
const post: MediaPost = {
  id: '123',
  text: 'Video post',
  media: [
    {
      id: '1',
      hasHls: false,
      variants: [
        {
          url: 'https://video.twimg.com/low.mp4',
          bitrate: 1000,
          width: 640,
          height: 360,
        },
        {
          url: 'https://video.twimg.com/high.mp4',
          bitrate: 4000,
          width: 1920,
          height: 1080,
        },
      ],
    },
  ],
}

/**
 * Creates a trusted pointer or keyboard activation without a browser DOM.
 *
 * @param detail - Click count, with zero representing keyboard activation.
 * @param isTrusted - Trust flag exposed to the component's event guard.
 */
function click(detail = 1, isTrusted = true): ToolbarClick {
  return {
    detail,
    isTrusted,
  }
}

/**
 * Runs the real toolbar component with controllable single-click timing and batch downloads.
 *
 * @param value - Initial captured post supplied to the toolbar fixture.
 */
function createButton(value: MediaPost | undefined = post) {
  const calls: DownloadRequest[][] = []
  const events: string[] = []
  const props = vue.shallowReactive({ post: value })
  const isPending = vue.shallowRef(false)
  const scope = vue.effectScope()
  const requestError = vue.shallowRef('')
  const duplicateRequests = vue.shallowRef<DownloadRequest[]>([])
  const preferences = vue.shallowRef(normalizePreferences({}))
  const isReady = vue.shallowRef(true)
  let confirmations = 0

  useDownloadPreferences.mockReturnValue({ preferences, isReady })
  useDownloadSubmission.mockReturnValue({
    isPending,
    requestError,
    duplicateRequests,
    async submit(requests: DownloadRequest[]) {
      calls.push(structuredClone(requests))
    },
    async confirmDuplicates() {
      confirmations++
    },
    dismissDuplicates() {
      duplicateRequests.value = []
    },
  })
  const state = scope.run(() =>
    setupComponent<{ post?: MediaPost }, ToolbarButtonState>(
      ToolbarDownloadButton,
      props,
      event => events.push(event),
    ),
  )

  expect.assert(state)

  return {
    props,
    state,
    calls,
    requestError,
    duplicateRequests,
    events,
    scope,
    isPending,
    preferences,
    isReady,
    get confirmations() {
      return confirmations
    },
    flushClick: () => vi.runOnlyPendingTimers(),
  }
}

test('a toolbar single-click opens the panel without starting a download', ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  button.state.handleClick(click())
  expect(button.events).toStrictEqual([])
  button.flushClick()
  expect(button.events).toStrictEqual(['open'])
  expect(button.calls).toStrictEqual([])
})

test('a double-click cancels the single-click and downloads the highest version once', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  button.state.handleClick(click(1))
  button.state.handleClick(click(2))
  await button.state.handleDoubleClick(click(2))
  button.flushClick()
  expect(button.events).toStrictEqual([])
  expect(button.calls.length).toBe(1)
  expect(button.calls[0]?.[0]?.url).toBe('https://video.twimg.com/high.mp4')
})

test('double-click downloads each available video while retaining original media positions', async ({
  onTestFinished,
}) => {
  const button = createButton({
    ...post,
    media: [
      { id: 'hls', hasHls: true, variants: [] },
      ...post.media,
      ...post.media,
    ],
  })

  onTestFinished(() => button.scope.stop())
  await button.state.handleDoubleClick(click(2))
  expect(button.calls[0]?.map(request => request.mediaIndex)).toStrictEqual([
    2, 3,
  ])
  expect(
    button.calls[0]?.every(
      request => request.url === 'https://video.twimg.com/high.mp4',
    ),
  ).toBe(true)
})

test('keyboard activation opens the panel immediately', ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  button.state.handleClick(click(0))
  expect(button.events).toStrictEqual(['open'])
  button.flushClick()
  expect(button.events.length).toBe(1)
})

test('untrusted or pending toolbar interactions do not open or download', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  button.state.handleClick(click(1, false))
  await button.state.handleDoubleClick(click(2, false))
  button.isPending.value = true
  button.state.handleClick(click())
  await button.state.handleDoubleClick(click(2))
  button.flushClick()
  expect(button.events).toStrictEqual([])
  expect(button.calls).toStrictEqual([])
})

test('post changes and teardown cancel a delayed panel opening', ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  button.state.handleClick(click())
  button.props.post = { ...post, id: '456' }
  button.flushClick()
  expect(button.events).toStrictEqual([])
  button.state.handleClick(click())
  button.scope.stop()
  button.flushClick()
  expect(button.events).toStrictEqual([])
})

test('missing MP4 data opens detection and duplicate downloads still require a trusted confirmation', async ({
  onTestFinished,
}) => {
  const button = createButton({ ...post, media: [] })

  onTestFinished(() => button.scope.stop())
  await button.state.handleDoubleClick(click(2))
  expect(button.events).toStrictEqual(['open'])
  expect(button.calls).toStrictEqual([])
  await button.state.confirmDuplicate(click(1, false))
  expect(button.confirmations).toBe(0)
  await button.state.confirmDuplicate(click())
  expect(button.confirmations).toBe(1)
})

test('double-clicks during HLS inspection submit the highest quality only once', async ({
  onTestFinished,
}) => {
  const button = createButton({
    ...post,
    media: [{ ...post.media[0]!, kind: 'video', hasHls: true }],
  })
  const rendition = { width: 3840, height: 2160, bitrate: 8000000 }

  onTestFinished(() => button.scope.stop())
  sendMessage.mockResolvedValueOnce([rendition])
  await Promise.all([
    button.state.handleDoubleClick(click(2)),
    button.state.handleDoubleClick(click(2)),
  ])
  expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
    type: 'get-hls-choices',
    postId: '123',
    mediaIndex: 1,
    mediaId: '1',
  })
  expect(button.calls).toMatchObject([[{ type: 'download-hls', rendition }]])
})

test('dismissing toolbar feedback clears duplicate and error notices without confirming', async ({
  onTestFinished,
}) => {
  const button = createButton()

  onTestFinished(() => button.scope.stop())
  expect(button.state.hasNotice.value).toBe(false)
  await button.state.handleDoubleClick(click(2))
  button.duplicateRequests.value = button.calls[0] ?? []
  expect(button.state.hasNotice.value).toBe(true)
  button.requestError.value = 'failed'
  button.state.dismissNotice()
  expect(button.state.hasNotice.value).toBe(false)
  expect(button.confirmations).toBe(0)
  button.requestError.value = 'failed'
  expect(button.state.hasNotice.value).toBe(true)
})

const mixedPost: MediaPost = {
  ...post,
  media: [
    {
      id: '10',
      kind: 'photo',
      imageUrl: 'https://pbs.twimg.com/media/example.jpg',
      variants: [],
      hasHls: false,
    },
    { id: '20', kind: 'video', variants: [], hasHls: true },
    ...post.media,
    {
      id: '30',
      kind: 'animated_gif',
      variants: post.media[0]!.variants,
      hasHls: false,
    },
  ],
}

test('double-click prefers every available video at its original index, including HLS', async ({
  onTestFinished,
}) => {
  const button = createButton(mixedPost)

  onTestFinished(() => button.scope.stop())
  const rendition = { width: 2160, height: 3840, bitrate: 12000000 }

  sendMessage.mockResolvedValueOnce([rendition])
  await button.state.handleDoubleClick(click(2))
  expect(button.calls).toMatchObject([
    [
      { type: 'download-hls', mediaIndex: 2, mediaId: '20', rendition },
      {
        type: 'download-video',
        mediaIndex: 3,
        url: 'https://video.twimg.com/high.mp4',
      },
    ],
  ])
})

test('changes between photos and all media apply to mounted buttons without unnecessary playlist lookups', async ({
  onTestFinished,
}) => {
  const button = createButton(mixedPost)

  onTestFinished(() => button.scope.stop())
  sendMessage.mockClear()
  button.preferences.value = normalizePreferences({
    mixedMediaPriority: 'photo',
  })
  await button.state.handleDoubleClick(click(2))
  expect(sendMessage).not.toHaveBeenCalled()
  expect(button.calls).toMatchObject([
    [{ type: 'download-image', mediaIndex: 1 }],
  ])
  button.preferences.value = normalizePreferences({ mixedMediaPriority: 'all' })
  sendMessage.mockResolvedValueOnce([])
  await button.state.handleDoubleClick(click(2))
  expect(button.calls[1]?.map(request => request.mediaIndex)).toEqual([
    1, 2, 3, 4,
  ])
})

test('double-click falls back to available media and avoids guessing before preferences load', async ({
  onTestFinished,
}) => {
  const button = createButton({
    ...post,
    media: [
      mixedPost.media[0]!,
      { ...mixedPost.media[1]!, unavailableReason: 'blocked' },
    ],
  })

  onTestFinished(() => button.scope.stop())
  button.isReady.value = false
  await button.state.handleDoubleClick(click(2))
  expect(button.events).toEqual(['open'])
  expect(button.calls).toEqual([])
  button.isReady.value = true
  await button.state.handleDoubleClick(click(2))
  expect(button.calls[0]).toMatchObject([
    { type: 'download-image', mediaIndex: 1 },
  ])
  button.props.post = post
  button.preferences.value = normalizePreferences({
    mixedMediaPriority: 'photo',
  })
  await button.state.handleDoubleClick(click(2))
  expect(button.calls[1]).toMatchObject([
    { type: 'download-video', mediaIndex: 1 },
  ])
})
