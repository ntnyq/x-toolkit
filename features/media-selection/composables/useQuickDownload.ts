import { mapAsync, toArray } from '@ntnyq/utils'
import { computed, shallowRef } from 'vue'
import { useDownloadSubmission } from '~/features/downloads'
import { QUICK_DOWNLOAD_MODES } from '../constants'
import { getHlsKey, listHlsSources, readHlsChoices } from '../utils/hlsChoices'
import {
  createQuickDownloadRequests,
  selectPreferredDownloads,
} from '../utils/selection'
import type { MixedMediaPriority } from '~/features/preferences'
import type { MediaPost, QualityPreference } from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'
import type { QuickDownloadMode } from '../constants'

/**
 * Live post and quality inputs for a quick download.
 */
interface UseQuickDownloadOptions {
  /**
   * Current post, checked again after HLS lookups finish.
   */
  getPost: () => MediaPost | undefined
  /**
   * Quality used to choose media variants for the quick action.
   */
  getQuality: () => QualityPreference
}

/**
 * Keep quick actions pending from the first playlist lookup through submission.
 *
 * @param options - Live inputs for choosing download sources.
 * @param options.getPost - Returns the current post before and after playlist lookups.
 * @param options.getQuality - Returns the preferred quality for automatic selection.
 */
export function useQuickDownload({
  getPost,
  getQuality,
}: UseQuickDownloadOptions) {
  const {
    isPending: isSubmitting,
    message,
    requestError,
    duplicateRequests,
    submit,
    confirmDuplicates,
    dismissDuplicates,
  } = useDownloadSubmission({
    getPosts: () => toArray(getPost()),
  })
  const isResolving = shallowRef(false)
  const isPending = computed(() => isResolving.value || isSubmitting.value)
  const quickRequests = computed(() =>
    createQuickDownloadRequests(getPost(), getQuality()),
  )

  /**
   * Applies the toolbar preference before inspecting any selected HLS sources.
   *
   * @param mode - Submit a single inline action or a toolbar batch.
   * @param priority - Double-click selection, unrestricted for the post bar.
   */
  async function submitQuickDownload(
    mode: QuickDownloadMode,
    priority: MixedMediaPriority = 'all',
  ) {
    const post = getPost()

    if (!post || isPending.value) {
      return
    }

    isResolving.value = true

    try {
      let requests = selectPreferredDownloads(quickRequests.value, priority)
      const sources = listHlsSources([post]).filter(source =>
        requests.some(request => request.mediaIndex === source.mediaIndex),
      )

      if (sources.length) {
        const quality = getQuality()
        const choices = new Map<string, ReplayRendition[]>()

        await mapAsync(sources, async source => {
          choices.set(getHlsKey(source), await readHlsChoices(source))
        })
        requests = selectPreferredDownloads(
          createQuickDownloadRequests(post, quality, choices),
          priority,
        )
      }

      if (getPost()?.id !== post.id) {
        return
      }

      if (
        requests[0]
        && (mode === QUICK_DOWNLOAD_MODES.batch || requests.length === 1)
      ) {
        return await submit(
          mode === QUICK_DOWNLOAD_MODES.single ? requests[0] : requests,
        )
      }
    } finally {
      isResolving.value = false
    }
  }

  return {
    isPending,
    message,
    requestError,
    duplicateRequests,
    submit,
    confirmDuplicates,
    dismissDuplicates,
    quickRequests,
    submitQuickDownload,
  }
}
