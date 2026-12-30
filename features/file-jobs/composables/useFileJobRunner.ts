import { convertToBytes, isString } from '@ntnyq/utils'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, readonly, ref, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { MAX_BYTES } from '~/features/memes/constants/limits'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import {
  BlobSaveCancelledError,
  BlobSaveError,
} from '~/utils/download/blobSaveErrors'
import { logger } from '~/utils/logger'
import { downloadFileJobItem, readFileJob } from '../utils/fileJob'
import {
  listenForFileActions,
  markFileTaskReady,
  reportFileTask,
  toTaskUpdate,
} from '../utils/taskQueue'
import type { DownloadRequest } from '~/features/downloads'
import type { MemeSaveResult } from '~/features/memes'
import type { FileJobProgress } from '../types'

/**
 * Page state with progress, failure details or saved output for one item.
 */
type FileJobItemState =
  | { status: 'pending' | 'cancelled' }
  | { status: 'failed'; message: string }
  | {
      status: 'complete'
      filename: string
      bytes: number
      savedId?: number
      savedPath?: string
      /**
       * Temporary access to this tab's already encoded GIF.
       */
      gif?: Blob
      /**
       * Local collection status independent of download completion.
       */
      collection?: MemeSaveResult['status'] | 'busy' | 'failed' | 'quota'
    }
  | { status: 'active'; progress: FileJobProgress }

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
 * Maximum combined size of completed GIFs retained for collection in this tab.
 */
const MAX_RETAINED_GIF_BYTES = convertToBytes(32, 'MB')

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

  /**
   * Keep at most 32 MiB in this tab for optional collection after conversion.
   * The saved files remain available to import after older entries expire.
   * @param gif - Completed conversion, never sent through extension messages.
   */
  function retainGif(gif?: Blob) {
    if (
      !gif
      || gif.size > MAX_BYTES
      || browser.extension?.inIncognitoContext
      || isDisposed
    ) {
      return
    }

    let remainingBytes = MAX_RETAINED_GIF_BYTES - gif.size

    for (const { state } of items.value.toReversed()) {
      if (state.status === 'complete' && state.gif) {
        if (state.gif.size > remainingBytes) {
          state.gif = undefined
        } else {
          remainingBytes -= state.gif.size
        }
      }
    }

    return gif
  }

  /**
   * Save a completed conversion on explicit activation without fetching it again.
   * @param index - Row in the restored job.
   * @param event - Trusted activation of the collection action.
   */
  async function collectGif(index: number, event: MouseEvent) {
    const item = items.value[index]
    const state = item?.state

    if (
      !event.isTrusted
      || isDisposed
      || !item
      || state?.status !== 'complete'
      || !state.gif
      || state.collection === 'busy'
      || browser.extension?.inIncognitoContext
    ) {
      return
    }

    const file = new File(
      [state.gif],
      `X-${item.request.postId}-${item.request.mediaIndex}.gif`,
      { type: 'image/gif' },
    )

    state.collection = 'busy'

    try {
      const { storeImage } = await import('~/features/memes/utils/images')

      if (isDisposed) {
        return
      }

      const { status } = await storeImage(file, item.request.postId)

      state.collection = status

      if (status === 'added' || status === 'duplicate') {
        state.gif = undefined
      }
    } catch (error) {
      state.collection =
        error instanceof DOMException && error.name === 'QuotaExceededError'
          ? 'quota'
          : 'failed'
    }
  }

  async function run(item: FileJobItem, controller: AbortController) {
    if (!job) {
      return
    }

    const id = item.queueId
    const { signal } = controller
    let lastProgress = 0

    try {
      const result = await downloadFileJobItem(item.request, {
        filenameTemplate: job.filenameTemplate,
        saveAs: job.saveAs,
        directory: job.directories?.[job.queueIds.indexOf(id)],
        signal,
        onProgress(progress) {
          if (signal.aborted) {
            return
          }

          item.state = { status: 'active', progress }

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
      item.state = { ...result, gif: retainGif(result.gif) }
    } catch (error) {
      if (signal.aborted || error instanceof BlobSaveCancelledError) {
        item.state = { status: 'cancelled' }
      } else {
        log.warn('GIF conversion failed', error)
        item.state = {
          status: 'failed',
          message: i18n.t(
            error instanceof BlobSaveError ? 'gif.saveFailed' : 'gif.failed',
          ),
        }
      }
    } finally {
      active.value = undefined
    }

    if (isDisposed) {
      return
    }

    const state = item.state

    await reportFileTask(
      pageId,
      id,
      state.status === 'complete'
        ? {
            state: 'complete',
            filename: state.filename,
            bytes: state.bytes,
            savedId: state.savedId,
            savedPath: state.savedPath,
          }
        : state.status === 'cancelled'
          ? { state: 'cancelled' }
          : { state: 'interrupted', error: 'downloadFailed' },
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
    item.state = { status: 'pending' }

    if (
      !(await markFileTaskReady(pageId, item.queueId, retry))
      && !isDisposed
      && item.state.status === 'pending'
    ) {
      item.state = {
        status: 'failed',
        message: i18n.t('gif.sourceUnavailable'),
      }
    }
  }

  function handleAction(id: number, action: 'start' | 'cancel' | 'retry') {
    const item = items.value.find(row => row.queueId === id)

    if (!item || isDisposed) {
      return false
    }

    if (action === 'cancel') {
      if (active.value?.id === id) {
        active.value.controller.abort()
      }

      item.state = { status: 'cancelled' }

      return true
    }

    if (isPermissionNeeded.value) {
      return false
    }

    if (action === 'retry') {
      if (!['failed', 'cancelled'].includes(item.state.status)) {
        return false
      }

      item.state = { status: 'pending' }

      return true
    }

    if (active.value || item.state.status !== 'pending') {
      return false
    }

    const controller = new AbortController()

    active.value = { id, controller }
    item.state = { status: 'active', progress: 'waiting' }
    run(item, controller).catch(fail)

    return true
  }

  async function registerPending() {
    for (const item of items.value) {
      if (isDisposed) {
        return
      }

      if (item.state.status === 'pending') {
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
      && ['failed', 'cancelled'].includes(item.state.status)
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

    for (const { state } of items.value) {
      if (state.status === 'complete') {
        state.gif = undefined
      }
    }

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
        state: { status: 'pending' },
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
      && items.value.some(item => item.state.status === 'pending'),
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
    collectGif,
  }
}
