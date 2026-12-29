import { useQuickDownload } from '~/features/media-selection/composables'
import { useDownloadPreferences } from '~/features/preferences/composables/useDownloadPreferences'
import type { CommandContext } from './commands'

/**
 * Share the post bar's preferred quality, queue and duplicate protection.
 * @param getContext - Resolve the main article and current account on demand.
 * @returns Live registry context and actions for confirming a duplicate.
 */
export function usePaletteDownloads(getContext: () => CommandContext) {
  const initialUrl = location.href
  const context = computed(getContext)
  const { preferences, isReady } = useDownloadPreferences()
  const {
    submitQuickDownload,
    quickRequests,
    duplicateRequests,
    confirmDuplicates,
    dismissDuplicates,
    requestError,
  } = useQuickDownload({
    getPost() {
      return location.href === initialUrl
        ? context.value.post?.media
        : undefined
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
                quickRequests.value.length === 1 ? 'single' : 'batch',
              )
          : undefined,
    }
  }

  return {
    initialUrl,
    context,
    withDownload,
    duplicateRequests,
    confirmDuplicates,
    dismissDuplicates,
    requestError,
  }
}
