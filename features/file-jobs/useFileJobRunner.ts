import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, readonly, ref, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import {
  BlobSaveCancelledError,
  BlobSaveError,
} from '~/utils/download/blobSaveErrors'
import { logger } from '~/utils/logger'
import { downloadFileJobItem, readFileJob } from './fileJob'
import {
  fileProgress,
  listenForFileActions,
  reportFileTask,
  waitForFileSlot,
} from './taskQueue'
import type { DownloadRequest } from '~/features/downloads/types'
import type { FileJobProgress } from './fileJob'

/**
 * Per-item states displayed while a conversion is queued, running, or finished.
 */
type FileJobItemState =
  | { status: 'pending' | 'duplicate' | 'cancelled' }
  | { status: 'failed'; message: string }
  | { status: 'complete'; filename: string; size?: string; bytes: number }
  | { status: 'active'; progress: FileJobProgress }

/**
 * One source from the background job and its current conversion state.
 */
interface FileJobItem {
  /**
   * Validated media source and metadata used to name the converted file.
   */
  queueId?: number
  request: DownloadRequest
  /**
   * Current progress or result for this item.
   */
  state: FileJobItemState
}

export function useFileJobRunner(jobType: 'image' | 'gif') {
  let disposed = false
  let stopListening: (() => void) | undefined
  let activeItem: AbortController | undefined
  let activeId: number | undefined
  /**
   * Whether the page is restoring the job and checking host access.
   */
  const isLoading = shallowRef(true)
  /**
   * Whether the page must request source host access from a user gesture.
   */
  const isPermissionNeeded = shallowRef(false)
  /**
   * Cancellation controller for the active run, including all selected items.
   */
  const activeController = shallowRef<AbortController>()
  /**
   * Validated requests and settings restored for this task tab.
   */
  const job = shallowRef<Awaited<ReturnType<typeof readFileJob>>>()
  /**
   * Reactive conversion rows backed by the source requests.
   */
  const items = ref<FileJobItem[]>([])
  /**
   * Localized error for job restoration or source host permission.
   */
  const pageError = shallowRef('')

  /**
   * Rows still waiting for their first conversion attempt.
   */
  const pendingItems = computed(() =>
    items.value.filter(item => item.state.status === 'pending'),
  )

  /**
   * Optional origin access needed to fetch X's source media in this extension tab.
   */
  const permission = {
    origins: [
      jobType === 'image'
        ? 'https://pbs.twimg.com/*'
        : 'https://video.twimg.com/*',
    ],
  }
  /**
   * Logger for task page access and item failures.
   */
  const log = logger.withTag(jobType)

  /**
   * Aborts the current run when the user cancels or leaves the page.
   */
  function cancelJob() {
    activeController.value?.abort()
    activeItem?.abort()
  }

  /**
   * Saves the selected items sequentially and records each result independently.
   *
   * @param selected - Pending rows or rows explicitly selected for another attempt.
   * @param event - User gesture that lets the page request host permission when needed.
   * @param retrying - Explicit request to restart a failed or cancelled item.
   */
  async function runJobItems(
    selected: FileJobItem[],
    event?: MouseEvent,
    retrying = false,
  ) {
    const settings = job.value

    if (
      disposed
      || isLoading.value
      || !settings
      || !selected.length
      || activeController.value
      || (event && !event.isTrusted)
    ) {
      return
    }

    pageError.value = ''
    const runController = new AbortController()

    activeController.value = runController

    try {
      const granted = !event || (await browser.permissions.request(permission))

      if (runController.signal.aborted) {
        return
      }

      if (!granted) {
        isPermissionNeeded.value = true
        pageError.value = i18n.t(`${jobType}.permissionDenied`)

        return
      }

      isPermissionNeeded.value = false

      for (const item of selected) {
        if (runController.signal.aborted) {
          break
        }

        if (item.state.status === 'cancelled' && !retrying) {
          continue
        }

        const id = item.queueId
        const controller = new AbortController()

        activeItem = controller
        activeId = id
        let lastProgress = 0

        try {
          if (id !== undefined) {
            await waitForFileSlot(id, controller.signal, retrying)
            controller.signal.throwIfAborted()
          }

          item.state = await downloadFileJobItem(
            item.request,
            settings,
            item.state.status === 'duplicate',
            controller.signal,
            progress => {
              if (
                id !== undefined
                && (typeof progress === 'string'
                  || Date.now() - lastProgress > 300)
              ) {
                lastProgress = Date.now()
                reportFileTask(id, fileProgress(progress))
                  .then(result => {
                    if (!result.ok) {
                      controller.abort()
                    }
                  })
                  .catch(() => controller.abort())
              }

              item.state = { status: 'active', progress }
            },
          )
        } catch (error) {
          if (
            controller.signal.aborted
            || (error instanceof DOMException && error.name === 'AbortError')
            || error instanceof BlobSaveCancelledError
          ) {
            item.state = { status: 'cancelled' }
          } else {
            log.warn('File download failed', error)
            item.state = {
              status: 'failed',
              message: i18n.t(
                error instanceof BlobSaveError
                  ? `${jobType}.saveFailed`
                  : `${jobType}.failed`,
              ),
            }
          }
        } finally {
          activeItem = undefined
          activeId = undefined
        }

        if (id !== undefined) {
          const state = item.state

          await reportFileTask(
            id,
            state.status === 'complete'
              ? {
                  state: 'complete',
                  filename: state.filename,
                  bytes: state.bytes,
                }
              : state.status === 'cancelled'
                ? { state: 'cancelled' }
                : {
                    state: 'interrupted',
                    error:
                      state.status === 'duplicate'
                        ? 'duplicateDownload'
                        : 'downloadFailed',
                  },
          )
        }
      }
    } catch (error) {
      if (runController.signal.aborted) {
        return
      }

      log.warn('Could not request media host permission', error)
      pageError.value = i18n.t(`${jobType}.permissionDenied`)
    } finally {
      activeController.value = undefined
    }
  }

  function start(event: MouseEvent) {
    return runJobItems(pendingItems.value, event)
  }

  function retry(index: number, event: MouseEvent) {
    const item = items.value[index]

    if (
      item
      && ['duplicate', 'failed', 'cancelled'].includes(item.state.status)
    ) {
      return runJobItems([item], event, true)
    }
  }

  function handleAction(id: number, action: 'retry' | 'cancel') {
    const item = items.value.find(row => row.queueId === id)

    if (!item) {
      return false
    }

    if (action === 'cancel') {
      if (activeId === id) {
        activeItem?.abort()
      }

      item.state = { status: 'cancelled' }

      return true
    }

    if (
      activeController.value
      || isPermissionNeeded.value
      || !['cancelled', 'failed', 'duplicate'].includes(item.state.status)
    ) {
      return false
    }

    runJobItems([item], undefined, true)

    return true
  }

  function dispose() {
    stopListening?.()
    disposed = true
    cancelJob()
  }

  onScopeDispose(dispose)
  useEventListener(window, 'pagehide', () => {
    dispose()
  })
  onMounted(async () => {
    try {
      const restored = await readFileJob(jobType === 'image')

      if (disposed) {
        return
      }

      if (!restored) {
        pageError.value = i18n.t(`${jobType}.sourceUnavailable`)

        return
      }

      job.value = restored

      if (restored.queueIds) {
        stopListening = listenForFileActions(handleAction)
      }

      items.value = restored.requests.map((request, index) => ({
        queueId: restored.queueIds?.[index],
        request,
        state: { status: 'pending' },
      }))
      const granted = await browser.permissions.contains(permission)

      if (disposed) {
        return
      }

      isPermissionNeeded.value = !granted
      isLoading.value = false

      if (granted) {
        await runJobItems(pendingItems.value)
      }
    } catch (error) {
      if (disposed) {
        return
      }

      log.warn('Could not load file task', error)
      pageError.value = i18n.t(`${jobType}.sourceUnavailable`)
    } finally {
      isLoading.value = false
    }
  })
  const isRunning = computed(() => Boolean(activeController.value))
  const canStart = computed(
    () => !isLoading.value && pendingItems.value.length > 0,
  )
  const rows = readonly(items)

  return {
    items: rows,
    isLoading,
    isPermissionNeeded,
    isRunning,
    canStart,
    pageError,
    start,
    retry,
    cancelJob,
  }
}
