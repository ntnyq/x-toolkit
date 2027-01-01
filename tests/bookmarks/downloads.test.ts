import { afterEach, expect, test, vi } from 'vitest'
import { effectScope, nextTick, watch } from 'vue'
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
