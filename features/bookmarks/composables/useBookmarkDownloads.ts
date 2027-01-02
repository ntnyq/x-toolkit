import { computed, onScopeDispose, shallowRef, triggerRef, watch } from 'vue'
import {
  ACTIVE_DOWNLOAD_STATES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { readLinks } from '../utils/media'
import { getSavedCounts, markSavedAttachment } from '../utils/selectionStats'
import type { MediaLink } from '../types'

/**
 * Interval for checking active downloads in visible libraries.
 */
const BOOKMARK_DOWNLOAD_POLL_INTERVAL_MS = 2000

/**
 * Keep account and filter changes independent from byte progress.
 */
interface UseBookmarkDownloadsOptions {
  /**
   * Current library account, omitted without a selected library.
   */
  getViewerId: () => string | undefined
  /**
   * Selected bookmark status filter.
   */
  getState: () => string
  /**
   * Report failed background refreshes through the library's error handler.
   */
  onError: (error: unknown) => void
}

/**
 * Synchronize visible active downloads and preserve stable query inputs.
 * @param options - Live account, filter and error handler.
 * @returns Download receipts, saved counts and explicit reload operation.
 */
export function useBookmarkDownloads(options: UseBookmarkDownloadsOptions) {
  const links = shallowRef<MediaLink[]>([])
  // Up to 17 attachments share one integer. Multiple formats set the same bit.
  const savedMasks = shallowRef(new Map<string, number>())
  let includeDetails = false
  const isVisible = shallowRef(!document.hidden)
  const hasActiveDownloads = computed(() =>
    links.value.some(link => ACTIVE_DOWNLOAD_STATES.includes(link.state)),
  )
  const savedCounts = computed<Map<string, number>>(previous =>
    getSavedCounts(savedMasks.value, previous),
  )
  const queryCounts = computed(() =>
    ['saved', 'partial', 'refresh'].includes(options.getState())
      ? savedCounts.value
      : undefined,
  )
  let pending: Promise<void> | undefined
  let isDisposed = false

  // Invalidate reads even when the user switches away and immediately returns.
  let refreshVersion = 0

  watch(
    options.getViewerId,
    () => {
      refreshVersion++
      savedMasks.value = new Map()
      includeDetails = false
      links.value = []
    },
    { flush: 'sync' },
  )

  /**
   * @param viewer - Active account, checked again after every asynchronous read.
   * @param activeOnly - Refresh only transfers retained for polling.
   * @returns Completion of the serialized refresh.
   */
  function updateLinks(viewer: string, activeOnly = false) {
    const requestVersion = ++refreshVersion
    const isCurrent = () =>
      !isDisposed
      && requestVersion === refreshVersion
      && options.getViewerId() === viewer
    const refresh = async () => {
      if (!isCurrent()) {
        return
      }

      try {
        const masks = activeOnly ? savedMasks.value : new Map<string, number>()
        let changed = false
        const keep = (link: MediaLink) => {
          if (
            link.state === DOWNLOAD_STATES.complete
            && markSavedAttachment(masks, link.postId, link.index)
          ) {
            changed = true
          }

          return includeDetails || ACTIVE_DOWNLOAD_STATES.includes(link.state)
        }
        const next = await readLinks(
          viewer,
          activeOnly ? links.value : undefined,
          activeOnly ? undefined : { keep },
        )

        if (isCurrent() && (!activeOnly || next !== links.value)) {
          if (activeOnly) {
            links.value = next.filter(keep)

            if (changed) {
              triggerRef(savedMasks)
            }
          } else {
            savedMasks.value = masks
            links.value = next
          }
        }
      } catch (error) {
        if (isCurrent()) {
          throw error
        }
      }
    }
    // A manual reload after submission must see the newly inserted receipts.
    const task = pending
      ? pending.catch(() => undefined).then(refresh)
      : refresh()

    pending = task

    return task.finally(() => {
      if (pending === task) {
        pending = undefined
      }
    })
  }

  function poll() {
    const viewer = options.getViewerId()

    if (viewer && !pending && isVisible.value && hasActiveDownloads.value) {
      updateLinks(viewer, true).catch(options.onError)
    }
  }

  function onVisibilityChange() {
    isVisible.value = !document.hidden

    if (isVisible.value) {
      poll()
    }
  }

  watch([isVisible, hasActiveDownloads], ([visible, active], _, cleanup) => {
    if (!visible || !active) {
      return
    }

    const timer = setInterval(poll, BOOKMARK_DOWNLOAD_POLL_INTERVAL_MS)

    cleanup(() => clearInterval(timer))
  })
  document.addEventListener('visibilitychange', onVisibilityChange)
  onScopeDispose(() => {
    isDisposed = true
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  /**
   * Keep cross-post duplicates available only during a save preview.
   * @param viewer - Account to load, omitted when closing the preview.
   */
  async function setSavePreview(viewer?: string) {
    if (viewer && viewer !== options.getViewerId()) {
      throw new Error('changed')
    }

    includeDetails = !!viewer

    if (viewer) {
      await updateLinks(viewer)

      // A cross-page refresh may have superseded the preview read.
      for (let refresh = pending; refresh; refresh = pending) {
        if (!includeDetails) {
          break
        }

        await refresh
      }

      if (!includeDetails || viewer !== options.getViewerId()) {
        throw new Error('changed')
      }
    } else {
      links.value = links.value.filter(link =>
        ACTIVE_DOWNLOAD_STATES.includes(link.state),
      )
    }
  }

  return {
    setSavePreview,
    links,
    savedCounts,
    queryCounts,
    updateLinks,
  }
}
