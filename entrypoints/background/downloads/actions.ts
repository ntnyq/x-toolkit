import { isUndefined } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_ACTIONS,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { getFileKey } from '../fileHistory'
import { isOutstanding } from './history'
import { canRetryGif } from './taskPages'
import type {
  DownloadAction,
  DownloadRequest,
  EnqueueResult,
} from '~/features/downloads/types'
import type { DownloadActions, EnqueueOptions } from './operations'
import type { DownloadManagerPorts } from './types'

/**
 * Resolve replacement sources and apply explicit user actions.
 * @param operations - Operations owned by the serialized download manager.
 * @returns Handlers bound to this manager's records.
 */
export function createDownloadActions(
  operations: DownloadActions & {
    /**
     * File task adapters, when supported.
     */
    files: DownloadManagerPorts['files']
  },
) {
  const {
    recordStore,
    runSerially,
    enqueue,
    controlRecord,
    startQueuedDownloads,
    files,
  } = operations
  const { loadDownloadRecords, reconcile, persist } = recordStore

  /**
   * Request a fresh capture only for failed tasks that have no reusable URL.
   *
   * @param id - Queue ID of the failed download.
   */
  function findRetrySource(id: number) {
    return runSerially(async () => {
      const record = (await loadDownloadRecords()).find(item => item.id === id)

      if (
        !record
        || record.state === DOWNLOAD_STATES.complete
        || isOutstanding(record)
      ) {
        return
      }

      if (
        record.request.type === DOWNLOAD_MESSAGES.downloadHls
        || (record.request.type === FILE_JOB_MESSAGES.fileTask
          && isUndefined(record.taskTabId))
      ) {
        if (
          record.request.type === FILE_JOB_MESSAGES.fileTask
          && record.request.kind !== MEDIA_KINDS.animatedGif
          && (await files?.readImageRequest(record))
        ) {
          return
        }

        if (
          record.request.type === DOWNLOAD_MESSAGES.downloadHls
          && record.broadcastId
        ) {
          return {
            type: 'replay',
            broadcastId: record.broadcastId,
          } as const
        }

        return record.request
      }
    })
  }

  /**
   * Changes one owned download or retries it with a recaptured source.
   * @param id - Native or original queue identifier.
   * @param action - Explicit user action.
   * @param options - Replacement tab and reservation handler.
   * @param options.retryTabId - Current source tab for replay retries.
   * @param options.onReserved - Associate new queue records after persistence.
   * @returns Result of the transfer operation.
   */
  function performAction(
    id: number,
    action: DownloadAction,
    {
      retryTabId,
      onReserved,
    }: Pick<EnqueueOptions, 'onReserved'> & { retryTabId?: number } = {},
  ): Promise<EnqueueResult | { ok: true }> {
    return runSerially(async () => {
      await reconcile()
      const downloadRecords = await loadDownloadRecords()
      const record = downloadRecords.find(
        item => item.id === id || item.queueId === id,
      )

      if (!record) {
        return {
          ok: false,
          error: 'foreignDownload',
        }
      }

      if (action === DOWNLOAD_ACTIONS.retry) {
        if (
          isOutstanding(record)
          || record.state === DOWNLOAD_STATES.complete
        ) {
          return {
            ok: false,
            error: 'retryUnavailable',
          }
        }

        if (record.request.type !== FILE_JOB_MESSAGES.fileTask) {
          return (
            await enqueue([record.request], {
              force: true,
              sourceTabId: retryTabId ?? record.sourceTabId,
              retryFormat: 'mp4',
              onReserved,
              retryRecord: record,
            })
          )[0]!.result
        }

        if (record.request.kind !== MEDIA_KINDS.animatedGif) {
          const image = await files?.readImageRequest(record)

          if (!image) {
            return {
              ok: false,
              error: 'sourceUnavailable',
            }
          }

          return (
            await enqueue([image], {
              force: true,
              retryRecord: record,
              onReserved,
            })
          )[0]!.result
        }

        if (
          isUndefined(record.taskTabId)
          || !canRetryGif(record, downloadRecords)
          || !(await files?.sendGifTaskAction(
            id,
            FILE_JOB_ACTIONS.retry,
            record.gifPageId,
          ))
        ) {
          return {
            ok: false,
            error: 'retryUnavailable',
          }
        }

        record.claimed = true
        record.state = DOWNLOAD_STATES.queued
        delete record.error
        delete record.progress
      } else {
        const error = await controlRecord(record, action)

        if (error) {
          return {
            ok: false,
            error,
          }
        }
      }

      await persist()
      await startQueuedDownloads()

      if (
        action === DOWNLOAD_ACTIONS.resume
        && record.state === DOWNLOAD_STATES.paused
        && record.error
      ) {
        return {
          ok: false,
          error: record.error,
        }
      }

      return {
        ok: true,
      }
    })
  }

  /**
   * A recaptured image must still match the original file, even after a post edit.
   *
   * @param id - Queue ID of the original file task.
   * @param request - Replacement request built from the latest capture.
   * @param onReserved - Links an eligible replacement after the queue write succeeds.
   */
  function retryFile(
    id: number,
    request: DownloadRequest,
    onReserved?: EnqueueOptions['onReserved'],
  ) {
    return runSerially(async () => {
      const record = (await loadDownloadRecords()).find(item => item.id === id)

      if (
        !record
        || record.request.type !== FILE_JOB_MESSAGES.fileTask
        || record.state === DOWNLOAD_STATES.complete
        || isOutstanding(record)
        || record.request.kind !== request.kind
        || record.request.postId !== request.postId
        || record.request.mediaIndex !== request.mediaIndex
        || (record.fileKey && record.fileKey !== (await getFileKey(request)))
      ) {
        return {
          ok: false,
          error: 'sourceUnavailable',
        }
      }

      return (
        await enqueue([request], {
          force: true,
          retryFormat: 'gif',
          onReserved,
          retryRecord: record,
        })
      )[0]!.result
    })
  }

  return {
    findRetrySource,
    performAction,
    retryFile,
  }
}
