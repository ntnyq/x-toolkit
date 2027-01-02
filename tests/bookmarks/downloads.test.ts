import { afterEach, expect, test, vi } from 'vitest'
import { effectScope, nextTick, ref, watch } from 'vue'
import { useBookmarkDownloads } from '~/features/bookmarks/composables/useBookmarkDownloads'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import type { MediaLink } from '~/features/bookmarks/types'

const readLinks = vi.hoisted(() => vi.fn())

vi.mock('~/features/bookmarks/utils/media', () => ({
  readLinks,
}))
afterEach(() => vi.useRealTimers())

test.each(['', 'new', 'saved', 'refresh', 'partial'])(
  'only reruns status-dependent queries for changed saved counts (%s)',
  async state => {
    const document = Object.assign(new EventTarget(), { hidden: false })

    vi.stubGlobal('document', document)
    vi.useFakeTimers()
    const scope = effectScope()
    const query = vi.fn()
    const link: MediaLink = {
      postId: '1',
      id: 1,
      index: 1,
      key: 'a',
      startedAt: 1,
      state: DOWNLOAD_STATES.queued,
      filename: 'a',
    }
    const pending = Promise.withResolvers<MediaLink[]>()

    readLinks
      .mockReset()
      .mockResolvedValueOnce([link])
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue([{ ...link, state: DOWNLOAD_STATES.complete }])
    const downloads = scope.run(() => {
      const downloads = useBookmarkDownloads({
        getViewerId: () => '1',
        getState: () => state,
        onError: vi.fn(),
      })

      watch(downloads.queryCounts, query)

      return downloads
    })!

    try {
      await downloads.updateLinks('1')
      await nextTick()
      document.hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(6000)
      expect(readLinks).toHaveBeenCalledOnce()
      document.hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(6000)
      expect(readLinks).toHaveBeenCalledTimes(2)
      pending.resolve([{ ...link, state: DOWNLOAD_STATES.inProgress }])
      await vi.advanceTimersByTimeAsync(1)
      expect(query).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(6000)
      expect(readLinks).toHaveBeenCalledTimes(3)
      expect(downloads.savedCounts.value.get('1')).toBe(1)
      expect(query).toHaveBeenCalledTimes(
        state === '' || state === 'new' ? 0 : 1,
      )
    } finally {
      scope.stop()
    }
  },
)

test.each(['switch', 'dispose', 'return', 'current'])(
  'reports download read errors only to the current library (%s)',
  async mode => {
    vi.stubGlobal(
      'document',
      Object.assign(new EventTarget(), { hidden: false }),
    )
    const scope = effectScope()
    const viewer = ref('1')
    const delayed = Promise.withResolvers<MediaLink[]>()

    readLinks.mockReset().mockReturnValueOnce(delayed.promise)

    try {
      const downloads = scope.run(() =>
        useBookmarkDownloads({
          getViewerId: () => viewer.value,
          getState: () => '',
          onError: vi.fn(),
        }),
      )!
      const task = downloads.updateLinks('1')

      if (mode === 'dispose') {
        scope.stop()
      }

      if (mode === 'switch' || mode === 'return') {
        viewer.value = '2'
      }

      if (mode === 'return') {
        viewer.value = '1'
      }

      delayed.reject(new Error('offline'))

      const result = await task.catch((error: Error) => error.message)

      expect(result).toBe(mode === 'current' ? 'offline' : undefined)
    } finally {
      scope.stop()
      vi.unstubAllGlobals()
    }
  },
)

test('counts distinct saved attachments without keeping completed filenames after preview closes', async () => {
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  const scope = effectScope()
  const receipts = [1, 1, 17].map((index, i) => ({
    postId: '1',
    id: i,
    startedAt: 1,
    key: String(i),
    index,
    state: DOWNLOAD_STATES.complete,
    filename: 'saved',
  }))

  readLinks
    .mockReset()
    .mockImplementation(async (_viewer, _current, { keep }) =>
      receipts.filter(keep),
    )

  try {
    const task = scope.run(() =>
      useBookmarkDownloads({
        getViewerId: () => '1',
        getState: () => 'saved',
        onError: vi.fn(),
      }),
    )!

    await task.updateLinks('1')
    expect(task.links.value).toHaveLength(0)
    expect(task.savedCounts.value.get('1')).toBe(2)
    await task.setSavePreview('1')
    expect(task.links.value).toHaveLength(3)
    await task.setSavePreview()
    expect(task.links.value).toHaveLength(0)
    expect(task.savedCounts.value.get('1')).toBe(2)
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})
