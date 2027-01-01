import { isUndefined } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_STATES,
  MAX_OUTSTANDING_DOWNLOADS,
} from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { isOutstanding } from './history'
import type { DownloadRecord } from '~/features/downloads/types'
import type { TaskUpdate } from '~/schemas/download/task'
import type { DownloadManagerPorts, TaskOwner } from './types'

/**
 * Operations shared by the task pages and the durable queue.
 */
interface TaskPageOptions {
  /**
   * Run all claims and mutations under the manager's existing lock.
   */
  runSerially: <T>(operation: () => Promise<T>) => Promise<T>
  /**
   * Load the current snapshot, including any rollback.
   */
  loadDownloadRecords: () => Promise<DownloadRecord[]>
  /**
   * Persist claims before a task can start.
   */
  persist: () => Promise<void>
  /**
   * Dispatch work after freeing a slot.
   */
  startQueuedDownloads: () => Promise<void>
  /**
   * Check whether navigation retained the expected task document.
   */
  ownsTaskTab: (
    record: DownloadRecord,
    tabId: number,
  ) => Promise<boolean> | undefined
  /**
   * Release a tab and interrupt unfinished work.
   */
  detachTaskTab: (record: DownloadRecord) => void
  /**
   * Persist a terminal result and advance the queue.
   */
  finishTask: (
    record: DownloadRecord,
    update: Exclude<TaskUpdate, { state: typeof DOWNLOAD_STATES.inProgress }>,
  ) => Promise<void>
  /**
   * Optional file task adapter for image permissions.
   */
  files: DownloadManagerPorts['files']
}
/**
 * Coordinate claims, reloads and progress for extension-owned task pages.
 * @param options - Access to the shared queue and tab ownership checks.
 * @returns Handlers for validated task messages and tab lifecycle events.
 */
export function createTaskPageHandlers(options: TaskPageOptions) {
  const {
    runSerially,
    loadDownloadRecords,
    persist,
    startQueuedDownloads,
    ownsTaskTab,
    detachTaskTab,
    finishTask,
    files,
  } = options

  /**
   * The task tab can claim its source once, even after a background restart.
   *
   * @param owner - Identity of the task and its assigned tab.
   * @param owner.id - Queue ID of the active HLS download.
   * @param owner.tabId - Tab requesting the source.
   */
  function claimHls({ id, tabId }: TaskOwner) {
    return runSerially(async () => {
      const record = (await loadDownloadRecords()).find(item => item.id === id)

      if (
        !record
        || record.request.type !== DOWNLOAD_MESSAGES.downloadHls
        || record.taskTabId !== tabId
        || record.state !== DOWNLOAD_STATES.inProgress
        || isUndefined(record.sourceTabId)
        || record.claimed
      ) {
        return
      }

      record.claimed = true
      await persist()

      return {
        request: record.request,
        sourceTabId: record.sourceTabId,
        directory: record.directory,
        broadcastId: record.broadcastId,
        filenameTemplate: record.filenameTemplate,
        saveAs: record.saveAs,
      }
    })
  }

  /**
   * Resume only tasks assigned to the granting tab.
   */
  function handleImageAccessGranted(tabId: number) {
    return runSerially(async () => {
      if (!(await files?.hasImagePermission())) {
        return false
      }

      const downloadRecords = await loadDownloadRecords()

      for (const item of downloadRecords) {
        if (
          item.taskTabId === tabId
          && item.request.type === FILE_JOB_MESSAGES.fileTask
          && item.request.kind !== MEDIA_KINDS.animatedGif
          && (item.state === DOWNLOAD_STATES.queued
            || item.state === DOWNLOAD_STATES.paused)
        ) {
          delete item.taskTabId
          delete item.progress
        }
      }

      await persist()
      await startQueuedDownloads()

      return true
    })
  }

  /**
   * A reload replaces all claims in this tab before any new starts. An old
   * save may already have reached the browser, so require an explicit retry.
   */
  function bindGifPage(tabId: number, pageId: string, release = false) {
    return runSerially(async () => {
      let hasChanges = false

      for (const record of await loadDownloadRecords()) {
        if (
          record.taskTabId !== tabId
          || record.request.type !== FILE_JOB_MESSAGES.fileTask
          || record.request.kind !== MEDIA_KINDS.animatedGif
          || (release
            ? record.gifPageId !== pageId
            : record.gifPageId === pageId)
        ) {
          continue
        }

        hasChanges = true
        record.gifPageId = release ? undefined : pageId
        delete record.claimed

        if (record.state === DOWNLOAD_STATES.inProgress) {
          record.state = DOWNLOAD_STATES.interrupted
          record.error = 'downloadFailed'
          delete record.progress
        }
      }

      if (hasChanges) {
        await persist()
        await startQueuedDownloads()
      }

      return hasChanges
    })
  }

  /**
   * Reject stale claims after a GIF page reload.
   */
  function markGifReady({
    id,
    tabId,
    pageId,
    retry,
  }: TaskOwner & { pageId: string; retry: boolean }) {
    return runSerially(async () => {
      const downloadRecords = await loadDownloadRecords()
      const record = downloadRecords.find(
        item => item.id === id && item.taskTabId === tabId,
      )

      if (
        !record
        || record.gifPageId !== pageId
        || record.request.type !== FILE_JOB_MESSAGES.fileTask
        || record.request.kind !== MEDIA_KINDS.animatedGif
      ) {
        return false
      }

      if (
        retry
        && !isOutstanding(record)
        && record.state !== DOWNLOAD_STATES.complete
      ) {
        if (!canRetryGif(record, downloadRecords)) {
          return false
        }

        record.state = DOWNLOAD_STATES.queued
        delete record.error
      }

      if (
        record.state !== DOWNLOAD_STATES.queued
        && record.state !== DOWNLOAD_STATES.paused
      ) {
        return false
      }

      record.claimed = true
      await persist()
      await startQueuedDownloads()

      return isOutstanding(record)
    })
  }

  /**
   * Free queue slots after a task page closes or navigates away. A batch
   * shares a single permission or GIF page, so one ownership check suffices.
   *
   * @param tabId - Tab reported by the browser.
   * @param checkNavigation - Keep the tasks if their original page is still open.
   * @returns Completion of the queue update.
   */
  function releaseTab(tabId: number, checkNavigation = false) {
    return runSerially(async () => {
      const tasks = (await loadDownloadRecords()).filter(
        record => record.taskTabId === tabId,
      )
      const [first] = tasks

      if (!first || (checkNavigation && (await ownsTaskTab(first, tabId)))) {
        return
      }

      for (const record of tasks) {
        detachTaskTab(record)
      }

      await persist()
      await startQueuedDownloads()
    })
  }

  /**
   * Only the active document may update its claimed task.
   */
  function updateTask({
    id,
    tabId,
    update,
    format = 'hls',
    pageId,
  }: TaskOwner & { update: TaskUpdate } & (
      | { format: 'gif'; pageId: string }
      | { format?: 'hls'; pageId?: never }
    )) {
    return runSerially(async () => {
      const record = (await loadDownloadRecords()).find(
        item => item.id === id && item.taskTabId === tabId,
      )

      if (
        !record
        || !record.claimed
        || record.state !== DOWNLOAD_STATES.inProgress
      ) {
        return false
      }

      if (
        format === 'hls'
          ? record.request.type !== DOWNLOAD_MESSAGES.downloadHls
          : record.gifPageId !== pageId
            || record.request.type !== FILE_JOB_MESSAGES.fileTask
            || record.request.kind !== MEDIA_KINDS.animatedGif
      ) {
        return false
      }

      if (update.state === DOWNLOAD_STATES.inProgress) {
        record.progress = update.progress

        return true
      }

      if (format === 'hls') {
        delete record.taskTabId
      }

      await finishTask(record, update)

      return true
    })
  }

  return {
    claimHls,
    handleImageAccessGranted,
    bindGifPage,
    markGifReady,
    releaseTab,
    updateTask,
  }
}

/**
 * Require both a free slot and exclusive ownership of this file.
 * @param record - GIF download selected for retry.
 * @param downloadRecords - Current queue and download history.
 * @returns Whether the retry can reserve a slot without duplicating active work.
 */
export function canRetryGif(
  record: DownloadRecord,
  downloadRecords: DownloadRecord[],
) {
  return (
    downloadRecords.filter(isOutstanding).length < MAX_OUTSTANDING_DOWNLOADS
    && !downloadRecords.some(
      item =>
        item.fileKey && item.fileKey === record.fileKey && isOutstanding(item),
    )
  )
}
