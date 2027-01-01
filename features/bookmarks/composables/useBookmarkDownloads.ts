import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import {
  ACTIVE_DOWNLOAD_STATES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { readLinks } from '../utils/media'
import type { MediaLink } from '../types'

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
  const isVisible = shallowRef(!document.hidden)
  const hasActiveDownloads = computed(() =>
    links.value.some(link => ACTIVE_DOWNLOAD_STATES.includes(link.state)),
  )
  const savedCounts = computed<Map<string, number>>(previous => {
    const saved = new Map<string, Set<number>>()

    for (const link of links.value) {
      if (link.state !== DOWNLOAD_STATES.complete) {
        continue
      }

      const indices = saved.get(link.postId) ?? new Set<number>()

      indices.add(link.index)
      saved.set(link.postId, indices)
    }

    // Multiple output formats for one attachment count once.
    if (
      previous?.size === saved.size
      && Array.from(saved).every(
        ([id, indices]) => previous.get(id) === indices.size,
      )
    ) {
      return previous
    }

    return new Map(Array.from(saved, ([id, indices]) => [id, indices.size]))
  })
  const queryCounts = computed(() =>
    ['saved', 'partial', 'refresh'].includes(options.getState())
      ? savedCounts.value
      : undefined,
  )
  let pending: Promise<void> | undefined
  let isDisposed = false

  function updateLinks(viewer: string, activeOnly = false) {
    const refresh = async () => {
      if (isDisposed || options.getViewerId() !== viewer) {
        return
      }

      const next = await readLinks(viewer, activeOnly ? links.value : undefined)

      if (!isDisposed && options.getViewerId() === viewer) {
        links.value = next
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

    const timer = setInterval(poll, 2000)

    cleanup(() => clearInterval(timer))
  })
  document.addEventListener('visibilitychange', onVisibilityChange)
  onScopeDispose(() => {
    isDisposed = true
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  return {
    links,
    savedCounts,
    queryCounts,
    updateLinks,
  }
}
