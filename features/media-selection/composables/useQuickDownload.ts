import { mapAsync, toArray } from '@ntnyq/utils'
import { computed, shallowRef } from 'vue'
import { useDownloadSubmission } from '~/features/downloads/composables'
import { getHlsKey, listHlsSources, readHlsChoices } from '../utils/hlsChoices'
import { createQuickDownloadRequests } from '../utils/selection'
import type { MediaPost, QualityPreference } from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'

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
  const resolving = shallowRef(false)
  const isPending = computed(() => resolving.value || isSubmitting.value)
  const quickRequests = computed(() =>
    createQuickDownloadRequests(getPost(), getQuality()),
  )

  async function submitQuickDownload(mode: 'single' | 'batch') {
    const post = getPost()

    if (!post || isPending.value) {
      return
    }

    resolving.value = true

    try {
      const sources = listHlsSources([post])
      const quality = getQuality()
      const choices = new Map<string, ReplayRendition[]>()

      if (sources.length) {
        await mapAsync(sources, async source => {
          choices.set(getHlsKey(source), await readHlsChoices(source))
        })
      }

      if (getPost()?.id !== post.id) {
        return
      }

      const requests = createQuickDownloadRequests(post, quality, choices)

      if (requests[0] && (mode === 'batch' || requests.length === 1)) {
        await submit(mode === 'single' ? requests[0] : requests)
      }
    } finally {
      resolving.value = false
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
