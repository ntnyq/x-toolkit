import { useQuickDownload } from '~/features/media-selection'
import { QUICK_DOWNLOAD_MODES } from '~/features/media-selection/constants'
import { useDownloadPreferences } from '~/features/preferences'
import type { CommandContext } from '../types'

/**
 * Share the post bar's preferred quality, queue and duplicate protection.
 * @param getContext - Resolve the current post and account on demand.
 * @returns Live registry context and actions for confirming a duplicate.
 */
export function usePaletteDownloads(getContext: () => CommandContext) {
  const initialUrl = location.href
  // A preloaded runner can receive several shortcuts without a route change.
  // Re-read non-reactive targets such as keyboard focus on every invocation.
  const contextSource = shallowRef(getContext)
  const context = computed(() => contextSource.value())

  /**
   * Invalidate the previous target before resolving download candidates.
   */
  function refreshContext() {
    triggerRef(contextSource)
  }

  const { preferences, isReady } = useDownloadPreferences()
  const {
    message: downloadMessage,
    submitQuickDownload,
    quickRequests,
    duplicateRequests,
    confirmDuplicates,
    dismissDuplicates,
    requestError,
  } = useQuickDownload({
    getPost() {
      if (location.href !== initialUrl) {
        return
      }

      // A playlist lookup can outlive a virtualized timeline row.
      const post = context.value.post

      return post?.focused ? getContext().post?.media : post?.media
    },
    getQuality: () => preferences.value.quality,
  })

  /**
   * Make the download command available only after preferences have loaded.
   * @param state - Current or freshly revalidated page context.
   * @returns A registry input sharing the quick download pipeline.
   */
  function withDownload(state: CommandContext): CommandContext {
    return {
      ...state,
      download:
        isReady.value
        && quickRequests.value.length
        && state.post?.media?.id === context.value.post?.media?.id
          ? () =>
              submitQuickDownload(
                quickRequests.value.length === 1
                  ? QUICK_DOWNLOAD_MODES.single
                  : QUICK_DOWNLOAD_MODES.batch,
              )
          : undefined,
    }
  }

  return {
    downloadMessage,
    refreshContext,
    initialUrl,
    context,
    withDownload,
    duplicateRequests,
    confirmDuplicates,
    dismissDuplicates,
    requestError,
  }
}
