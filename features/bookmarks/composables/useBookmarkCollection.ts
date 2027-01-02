import { ref, shallowRef } from 'vue'
import { collect, createControls, identifyViewer } from '../utils/collect'
import type { Ref } from 'vue'
import type { Account } from '~/schemas/bookmarks/model'
import type { BookmarkDialogMode } from '../types'

/**
 * Confirmed scan ownership and publication hooks.
 */
interface UseBookmarkCollectionOptions {
  /**
   * Current confirmation dialog.
   */
  mode: Ref<BookmarkDialogMode | undefined>
  /**
   * Shared busy guard and error reporter.
   */
  runLibraryAction: (action: () => Promise<unknown>) => Promise<void>
  /**
   * Invalidate reads for the previous account before collecting.
   */
  select: (id: string) => void
  /**
   * Publish committed progress.
   */
  selectLibraryAccount: (account: Account) => void
  /**
   * Refresh metadata after releasing the scan controls.
   */
  load: (id: string) => Promise<void>
}
/**
 * Verify the active viewer and manage a user-confirmed collection.
 * @param options - Dialog and account coordination.
 * @returns Scan controls, detected viewer and confirmation actions.
 */
export function useBookmarkCollection(options: UseBookmarkCollectionOptions) {
  const { mode, runLibraryAction, select, selectLibraryAccount, load } = options
  /**
   * Scan controls live only while the library is open.
   */
  const controls = ref<ReturnType<typeof createControls>>()

  /**
   * Account awaiting confirmation after the dedicated home page check.
   */
  const detected = shallowRef<Awaited<ReturnType<typeof identifyViewer>>>()

  /**
   * Foreground scans are driven by the page, never by a background timer.
   */
  async function start() {
    await runLibraryAction(async () => {
      const viewer = await identifyViewer()

      detected.value = viewer
      mode.value = 'collect'
    })
  }

  /**
   * Start a fresh source only after confirming the verified numeric owner.
   */
  function confirmScan() {
    const viewer = detected.value

    if (!viewer) {
      return
    }

    mode.value = undefined

    return runLibraryAction(async () => {
      controls.value = createControls()

      try {
        select(viewer.viewerId)
        await collect(viewer, controls.value, selectLibraryAccount)
      } finally {
        controls.value = undefined
        await load(viewer.viewerId)
      }
    })
  }

  /**
   * Resume from the last acknowledged continuation.
   */
  function togglePause() {
    if (controls.value) {
      controls.value.paused = !controls.value.paused
      controls.value.idle = false
    }
  }

  return {
    controls,
    detected,
    start,
    confirmScan,
    togglePause,
  }
}
