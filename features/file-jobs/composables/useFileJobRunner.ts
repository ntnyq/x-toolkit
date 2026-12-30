import { isString } from '@ntnyq/utils'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, readonly, ref, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import {
  BlobSaveCancelledError,
  BlobSaveError,
} from '~/utils/download/blobSaveErrors'
import { logger } from '~/utils/logger'
import { FILE_JOB_STATES } from '../constants'
import { downloadFileJobItem, readFileJob } from '../utils/fileJob'
import {
  listenForFileActions,
  markFileTaskReady,
  reportFileTask,
  toTaskUpdate,
} from '../utils/taskQueue'
import type { DownloadRequest } from '~/features/downloads'
import type { FileJobAction } from '~/schemas/fileJob/actions'
import type { FileJobProgress } from '../types'

/**
 * Page state with progress, failure details or saved output for one item.
 */
type FileJobItemState =
  | {
      status: typeof FILE_JOB_STATES.pending | typeof FILE_JOB_STATES.cancelled
    }
  | { status: typeof FILE_JOB_STATES.failed; message: string }
  | {
      status: typeof FILE_JOB_STATES.complete
      filename: string
      bytes: number
      savedId?: number
      savedPath?: string
    }
  | { status: typeof FILE_JOB_STATES.active; progress: FileJobProgress }

/**
 * Links a session source to its queue record and local conversion state.
 */
interface FileJobItem {
  /**
   * Queue identity assigned before opening the converter.
   */
  queueId: number
  /**
   * Validated source held only for the current browser session.
   */
  request: DownloadRequest
  /**
   * Conversion state for the task page.
   */
  state: FileJobItemState
}

/**
 * Origin access required to fetch the animation's source MP4.
 */
const VIDEO_HOST_PERMISSION = { origins: ['https://video.twimg.com/*'] }
/**
 * Diagnostic context for conversion and queue communication failures.
 */
const log = logger.withTag('gif')

/**
 * Restores the tab's job and runs one conversion at a time on queue commands.
 *
 * @returns Read-only items, permission and error state, and controls for the job.
 */
export function useFileJobRunner() {
  const pageId = crypto.randomUUID()
  let isDisposed = false
  let stopListening: (() => void) | undefined
  let job: Awaited<ReturnType<typeof readFileJob>>
  const isLoading = shallowRef(true)
  const isPermissionNeeded = shallowRef(false)
  const items = ref<FileJobItem[]>([])
  const pageError = shallowRef('')
  const active = shallowRef<{ id: number; controller: AbortController }>()

  // A cancelled save can outlive its queue slot. Serialize cleanup locally so
  // the background can continue processing messages while a save dialog closes.
  let pendingRun: Promise<void> | undefined

  /**
   * Report only the conversion attempt still owned by this page.
   * @param item - Restored GIF queue entry.
   * @param controller - Cancellation and identity of this attempt.
   */
  async function run(item: FileJobItem, controller: AbortController) {
    if (!job) {
      return
    }

    const id = item.queueId
    const { signal } = controller
    let lastProgress = 0

    try {
      signal.throwIfAborted()
      const result = await downloadFileJobItem(item.request, {
        filenameTemplate: job.filenameTemplate,
        saveAs: job.saveAs,
        directory: job.directories?.[job.queueIds.indexOf(id)],
        signal,
        onProgress(progress) {
          if (signal.aborted) {
            return
          }

          item.state = { status: FILE_JOB_STATES.active, progress }

          // Report phase changes immediately and throttle frame updates to one per 300 ms.
          if (isString(progress) || Date.now() - lastProgress > 300) {
            lastProgress = Date.now()
            reportFileTask(pageId, id, toTaskUpdate(progress))
              .then(ok => {
                if (!ok) {
                  controller.abort()
                }
              })
              .catch(() => controller.abort())
          }
        },
      })

      signal.throwIfAborted()
      item.state = result
    } catch (error) {
      // A remote cancellation already settled this attempt in the manager.
      // Never overwrite a retry of the same queue ID with its late result.
      if (active.value?.controller !== controller) {
        return
      }

      if (signal.aborted || error instanceof BlobSaveCancelledError) {
        item.state = { status: FILE_JOB_STATES.cancelled }
      } else {
        log.warn('GIF conversion failed', error)
        item.state = {
          status: FILE_JOB_STATES.failed,
          message: i18n.t(
            error instanceof BlobSaveError ? 'gif.saveFailed' : 'gif.failed',
          ),
        }
      }
    } finally {
      if (active.value?.controller === controller) {
        active.value = undefined
      }
    }

    if (isDisposed) {
      return
    }

    const state = item.state

    await reportFileTask(
      pageId,
      id,
      state.status === FILE_JOB_STATES.complete
        ? {
            state: DOWNLOAD_STATES.complete,
            filename: state.filename,
            bytes: state.bytes,
            savedId: state.savedId,
            savedPath: state.savedPath,
          }
        : state.status === FILE_JOB_STATES.cancelled
          ? { state: DOWNLOAD_STATES.cancelled }
          : { state: DOWNLOAD_STATES.interrupted, error: 'downloadFailed' },
    )
  }

  function fail(error: unknown) {
    if (isDisposed) {
      return
    }

    log.warn('Could not update GIF task', error)
    pageError.value = i18n.t('gif.sourceUnavailable')
  }

  async function ready(item: FileJobItem, retry: boolean) {
    item.state = { status: FILE_JOB_STATES.pending }

    if (
      !(await markFileTaskReady(pageId, item.queueId, retry))
      && !isDisposed
      && item.state.status === FILE_JOB_STATES.pending
    ) {
      item.state = {
        status: FILE_JOB_STATES.failed,
        message: i18n.t('gif.sourceUnavailable'),
      }
    }
  }

  /**
   * Reserve a slot immediately and wait for any cancelled encoder to finish.
   * @param id - Queue item targeted by the background.
   * @param action - Request for the current converter document.
   * @returns Whether the page accepted the action.
   */
  function handleAction(id: number, action: FileJobAction) {
    const item = items.value.find(row => row.queueId === id)

    if (!item || isDisposed) {
      return false
    }

    if (action === FILE_JOB_ACTIONS.cancel) {
      if (active.value?.id === id) {
        active.value.controller.abort()
        active.value = undefined
      }

      item.state = { status: FILE_JOB_STATES.cancelled }

      return true
    }

    if (isPermissionNeeded.value) {
      return false
    }

    if (action === FILE_JOB_ACTIONS.retry) {
      if (
        item.state.status !== FILE_JOB_STATES.failed
        && item.state.status !== FILE_JOB_STATES.cancelled
      ) {
        return false
      }

      item.state = { status: FILE_JOB_STATES.pending }

      return true
    }

    if (active.value || item.state.status !== FILE_JOB_STATES.pending) {
      return false
    }

    const controller = new AbortController()

    active.value = { id, controller }
    item.state = {
      status: FILE_JOB_STATES.active,
      progress: DOWNLOAD_PHASES.waiting,
    }
    const startConversion = () =>
      active.value?.controller === controller && !isDisposed
        ? run(item, controller)
        : undefined
    const operation = pendingRun
      ? pendingRun.then(startConversion)
      : run(item, controller)

    const settled = operation.catch(fail).finally(() => {
      if (pendingRun === settled) {
        pendingRun = undefined
      }
    })

    pendingRun = settled

    return true
  }

  async function registerPending() {
    for (const item of items.value) {
      if (isDisposed) {
        return
      }

      if (item.state.status === FILE_JOB_STATES.pending) {
        await ready(item, false)
      }
    }
  }

  async function authorize(event: MouseEvent) {
    if (!event.isTrusted || isLoading.value || isDisposed) {
      return false
    }

    if (!isPermissionNeeded.value) {
      return true
    }

    isLoading.value = true

    try {
      const granted = await browser.permissions.request(VIDEO_HOST_PERMISSION)

      if (isDisposed) {
        return false
      }

      isPermissionNeeded.value = !granted
      pageError.value = granted ? '' : i18n.t('gif.permissionDenied')

      return granted
    } catch {
      pageError.value = i18n.t('gif.permissionDenied')

      return false
    } finally {
      isLoading.value = false
    }
  }

  async function start(event: MouseEvent) {
    if (await authorize(event)) {
      await registerPending().catch(fail)
    }
  }

  async function retry(index: number, event: MouseEvent) {
    const item = items.value[index]

    if (
      item
      && (item.state.status === FILE_JOB_STATES.failed
        || item.state.status === FILE_JOB_STATES.cancelled)
      && (await authorize(event))
    ) {
      await ready(item, true).catch(fail)
    }
  }

  function cancelJob() {
    active.value?.controller.abort()
  }

  function dispose() {
    if (isDisposed) {
      return
    }

    isDisposed = true
    stopListening?.()
    cancelJob()

    if (job) {
      browser.runtime
        .sendMessage({ type: FILE_JOB_MESSAGES.releaseGifPage, pageId })
        .catch(error => log.warn('Could not release GIF page', error))
    }
  }

  onScopeDispose(dispose)
  useEventListener(window, 'pagehide', dispose)
  onMounted(async () => {
    try {
      const restored = await readFileJob(pageId)

      if (isDisposed) {
        return
      }

      if (!restored) {
        pageError.value = i18n.t('gif.sourceUnavailable')

        return
      }

      job = restored
      items.value = restored.requests.map((request, index) => ({
        queueId: restored.queueIds[index]!,
        request,
        state: { status: FILE_JOB_STATES.pending },
      }))
      stopListening = listenForFileActions(pageId, handleAction)
      const granted = await browser.permissions.contains(VIDEO_HOST_PERMISSION)

      if (isDisposed) {
        return
      }

      isPermissionNeeded.value = !granted

      if (granted) {
        await registerPending()
      }
    } catch (error) {
      fail(error)
    } finally {
      isLoading.value = false
    }
  })

  const readonlyItems = readonly(items)
  const isRunning = computed(() => Boolean(active.value))
  const canStart = computed(
    () =>
      !isLoading.value
      && isPermissionNeeded.value
      && items.value.some(
        item => item.state.status === FILE_JOB_STATES.pending,
      ),
  )

  return {
    items: readonlyItems,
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
