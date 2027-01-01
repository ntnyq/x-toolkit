import { isUndefined } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_ACTIONS,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { isOutstanding } from './history'
import type { DownloadAction, DownloadRecord } from '~/features/downloads/types'
import type { DownloadManagerPorts } from './types'

/**
 * Bind task transitions to the same browser and image requests as the queue.
 * @param ports - Native download and extension task adapters.
 * @param imageControllers - Active image transfers keyed by queue ID.
 * @returns Operation used by direct and archive controls inside the serial queue.
 */
export function createDownloadControl(
  ports: DownloadManagerPorts,
  imageControllers: Map<number, AbortController>,
) {
  const files = ports.files

  /**
   * Change one task inside the serialization lock. Dispatch only after every
   * target of an archive operation has been updated.
   * @param record - Live queue entry under the manager lock.
   * @param action - Pause, resume or cancel without creating a new task.
   * @param archive - Allow pausing queued archive files.
   * @returns A rejection reason, or undefined after a successful update.
   */
  async function controlRecord(
    record: DownloadRecord,
    action: Exclude<DownloadAction, typeof DOWNLOAD_ACTIONS.retry>,
    archive = false,
  ) {
    if (!isOutstanding(record)) {
      return 'finishedDownload'
    }

    const { id, request } = record

    if (action !== DOWNLOAD_ACTIONS.cancel) {
      // A running conversion, image save or HLS job cannot be suspended.
      if (
        (request.type === FILE_JOB_MESSAGES.fileTask && !archive)
        || (request.type !== DOWNLOAD_MESSAGES.downloadVideo
          && record.state === DOWNLOAD_STATES.inProgress)
      ) {
        return 'pauseUnavailable'
      }

      if (action === DOWNLOAD_ACTIONS.resume) {
        if (record.state !== DOWNLOAD_STATES.paused) {
          return 'resumeUnavailable'
        }

        record.state = DOWNLOAD_STATES.queued
      } else if (record.state !== DOWNLOAD_STATES.paused) {
        if (id >= 0 && record.state === DOWNLOAD_STATES.inProgress) {
          await ports.pause(id)
        }

        record.state = DOWNLOAD_STATES.paused
      }

      return
    }

    if (request.type === FILE_JOB_MESSAGES.fileTask) {
      if (request.kind === MEDIA_KINDS.animatedGif) {
        await files?.sendGifTaskAction(
          id,
          FILE_JOB_ACTIONS.cancel,
          record.gifPageId,
        )
      } else {
        imageControllers.get(id)?.abort()
        imageControllers.delete(id)
        delete record.taskTabId
      }
    } else if (request.type === DOWNLOAD_MESSAGES.downloadHls) {
      if (!isUndefined(record.taskTabId)) {
        await ports.cancelHls?.(id)
        delete record.taskTabId
      }
    } else if (id >= 0) {
      await ports.cancel(id)
    }

    record.state = DOWNLOAD_STATES.cancelled
    delete record.progress
    delete record.claimed
    record.error =
      request.type === FILE_JOB_MESSAGES.fileTask ? undefined : 'USER_CANCELED'
  }

  return controlRecord
}
