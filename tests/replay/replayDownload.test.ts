import { createDeferred } from '@ntnyq/utils'
import { expect, test, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { ReplaySegmentError } from '../../entrypoints/replay/replayErrors'
import { useReplayDownload } from '../../entrypoints/replay/useReplayDownload'
import { normalizePreferences } from '../../features/preferences/utils/preferences'
import type { HlsSource } from '~/schemas/replay/video'

const { download, request } = vi.hoisted(() => ({
  download: vi.fn(),
  request: vi.fn(),
}))

vi.mock('#imports', () => ({
  browser: { permissions: { request } },
}))
vi.mock('../../entrypoints/replay/downloadReplay', () => ({
  downloadReplay: download,
}))
vi.mock('@vueuse/core', () => ({
  useEventListener: vi.fn(),
}))
const trusted: Partial<MouseEvent> = { isTrusted: true }
const click = trusted as MouseEvent

function setup(source?: HlsSource) {
  vi.resetAllMocks()
  vi.stubGlobal('window', {})
  const scope = effectScope()
  const quality = shallowRef<'highest' | '360p'>('highest')
  const replay = {
    post: { id: '123', broadcastId: 'abc', text: '', media: [] },
    playlist: 'https://video.twimg.com/master.m3u8',
  }
  const state = scope.run(() =>
    useReplayDownload({
      getSource: () => source ?? replay,
      quality,
      getPreferences: () => normalizePreferences({}),
    }),
  )

  expect.assert(state)

  return {
    state,
    scope,
    quality,
  }
}

test('cancel or disposal during permission lookup prevents replay execution', async () => {
  for (const dispose of [true, false]) {
    const { state, scope } = setup()
    const permission = createDeferred<boolean>()

    request.mockReturnValue(permission.promise)
    await state.startReplayDownload({ isTrusted: false } as MouseEvent)
    expect(request).not.toHaveBeenCalled()
    const pending = state.startReplayDownload(click)

    expect(request).toHaveBeenCalledOnce()

    if (dispose) {
      scope.stop()
    } else {
      state.cancel()
    }

    permission.resolve(true)
    await pending
    expect(download).not.toHaveBeenCalled()

    expect(state.progress.value?.phase).toBe('cancelled')

    scope.stop()
  }
})
test('segment retry uses the exact candidate and expires when quality changes', async ({
  onTestFinished,
}) => {
  const { state, scope, quality } = setup()

  onTestFinished(() => scope.stop())
  request.mockResolvedValue(true)
  const retry = {
    videoUrl: 'https://video.twimg.com/low.m3u8',
    rendition: { width: 640, height: 360, bitrate: 1000 },
    failedUrls: [],
  }

  download.mockRejectedValue(new ReplaySegmentError(2, retry, {}))
  await state.startReplayDownload(click)
  expect(state.renditionRetry.value).toEqual(retry)
  await state.retry(click)
  expect(download).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ quality: 'highest', retry }),
  )
  quality.value = '360p'
  await state.retry(click)
  expect(state.renditionRetry.value).toBeUndefined()
  expect(download).toHaveBeenCalledTimes(2)
})

test('denied host access stops an ordinary video before fetching and permits retry', async ({
  onTestFinished,
}) => {
  const video = {
    postId: '123',
    mediaIndex: 2,
    mediaId: '456',
    playlist: 'https://video.twimg.com/master.m3u8?tag=1',
  }
  const { state, scope } = setup(video)

  onTestFinished(() => scope.stop())
  request.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await state.startReplayDownload(click)
  expect(request).toHaveBeenCalledWith({
    origins: ['https://video.twimg.com/*'],
  })
  expect(download).not.toHaveBeenCalled()
  expect(state.errorMessage.value).toBe('replay.permissionDenied')
  await state.startReplayDownload(click)
  expect(download.mock.calls[0]?.[0]).toEqual(video)
  expect(state.progress.value?.phase).toBe('complete')
})
