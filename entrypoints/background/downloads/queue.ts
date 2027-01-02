import { isUndefined } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { logger } from '~/utils/logger'
import { isOutstanding } from './history'
import type { DownloadRecord } from '~/features/downloads/types'
import type { DownloadManagerPorts } from './types'

/**
 * Logger for native transfer management and queue reconciliation.
 */
const log = logger.withTag('downloads')

/**
 * Operations on the manager's current serialized snapshot.
 */
interface QueueOptions {
  /**
   * Native and file task adapters.
   */
  ports: DownloadManagerPorts
  /**
   * Load the current records after any rollback.
   */
  loadDownloadRecords: () => Promise<DownloadRecord[]>
  /**
   * Persist before and after native handoff.
   */
  persist: () => Promise<void>
  /**
   * Start a cancellable image task.
   */
  startImage: (record: DownloadRecord) => Promise<void>
  /**
   * Restore an identity when Firefox reuses a native ID.
   */
  allocateQueueId: (downloadRecords: DownloadRecord[]) => number
  /**
   * Remove excess terminal records after dispatch.
   */
  pruneHistory: () => boolean
}
/**
 * @param options - Manager operations invoked inside the existing serialization lock.
 * @returns FIFO dispatcher bound to one download manager.
 */
export function createQueueDispatcher(options: QueueOptions) {
  const {
    ports,
    loadDownloadRecords,
    persist,
    startImage,
    allocateQueueId,
    pruneHistory,
  } = options
  const files = ports.files

  /**
   * Fills available transfer slots from the persisted FIFO queue.
   * A persisted handoff marker prevents automatic duplication after worker termination.
   *
   * @param concurrency - Limit already read during admission, when available.
   * @returns Completion of currently eligible native starts.
   */
  async function startQueuedDownloads(concurrency?: number) {
    const downloadRecords = await loadDownloadRecords()
    const queued = downloadRecords.filter(
      record => record.state === DOWNLOAD_STATES.queued,
    )

    if (queued.length && isUndefined(concurrency)) {
      try {
        concurrency = (await ports.readPreferences()).concurrency
      } catch (error) {
        log.warn('Could not read the download queue limit', error)
      }
    }

    // Exclusive converters occupy one slot regardless of remaining native capacity.
    let nativeRecords: Map<number, DownloadRecord> | undefined
    let inProgressCount = 0
    let hasActiveGif = false
    let hasActiveHls = false

    function markActive({ request }: DownloadRecord) {
      inProgressCount++

      if (request.type === DOWNLOAD_MESSAGES.downloadHls) {
        hasActiveHls = true
      }

      if (
        request.type === FILE_JOB_MESSAGES.fileTask
        && request.kind === MEDIA_KINDS.animatedGif
      ) {
        hasActiveGif = true
      }
    }

    for (const record of downloadRecords) {
      if (record.state === DOWNLOAD_STATES.inProgress) {
        markActive(record)
      }
    }

    for (const record of queued) {
      if (isUndefined(concurrency) || inProgressCount >= concurrency) {
        break
      }

      if (record.request.type === FILE_JOB_MESSAGES.fileTask) {
        if (record.request.kind === MEDIA_KINDS.animatedGif) {
          if (!record.claimed || hasActiveGif) {
            continue
          }
        } else if (!isUndefined(record.taskTabId)) {
          continue
        }
      }

      if (
        record.request.type === DOWNLOAD_MESSAGES.downloadHls
        && hasActiveHls
      ) {
        continue
      }

      record.starting = true

      try {
        await persist()
      } catch (error) {
        record.starting = false
        log.warn('Could not persist download handoff', error)
        break
      }

      try {
        if (record.request.type === FILE_JOB_MESSAGES.fileTask) {
          if (record.request.kind === MEDIA_KINDS.animatedGif) {
            if (
              !(await files?.sendGifTaskAction(
                record.id,
                FILE_JOB_ACTIONS.start,
                record.gifPageId,
              ))
            ) {
              throw new Error('sourceUnavailable')
            }
          } else {
            await startImage(record)
          }
        } else if (record.request.type === DOWNLOAD_MESSAGES.downloadHls) {
          if (!ports.openHls || isUndefined(record.sourceTabId)) {
            throw new Error(
              record.archiveRefs?.length
                ? 'sourceUnavailable'
                : 'invalidRequest',
            )
          }

          record.taskTabId = await ports.openHls(record.request, {
            id: record.id,
            sourceTabId: record.sourceTabId,
            broadcastId: record.broadcastId,
          })
        } else if (record.id >= 0) {
          await ports.resume(record.id)
        } else {
          const nativeId = await ports.download({
            url: record.request.url,
            filename: record.filename,
            conflictAction: 'uniquify',
            saveAs: record.saveAs ?? false,
          })

          // Build once on the first native launch, then follow ID reuse within this batch.
          nativeRecords ??= new Map(
            downloadRecords
              .filter(item => item.id >= 0)
              .map(item => [item.id, item]),
          )
          const previous = nativeRecords.get(nativeId)

          if (previous) {
            // Firefox can assign a previous session's native ID to a new transfer.
            previous.id = previous.queueId ?? allocateQueueId(downloadRecords)

            if (isOutstanding(previous)) {
              previous.state = DOWNLOAD_STATES.missing
            }
          }

          record.id = nativeId
          nativeRecords.set(nativeId, record)
        }

        record.state = DOWNLOAD_STATES.inProgress
        record.error = undefined
        markActive(record)
      } catch (error) {
        record.state =
          record.id >= 0
            ? DOWNLOAD_STATES.paused
            : error instanceof Error && error.message === 'USER_CANCELED'
              ? DOWNLOAD_STATES.cancelled
              : DOWNLOAD_STATES.interrupted
        record.error = error instanceof Error ? error.message : 'downloadFailed'
      }

      record.starting = false

      try {
        await persist()
      } catch (error) {
        // The native side effect already happened: retain ownership in memory
        // and stop starting further tasks until persistence can succeed again.
        log.warn('Could not persist download state', error)
        break
      }
    }

    if (pruneHistory()) {
      try {
        await persist()
      } catch (error) {
        log.warn('Could not persist download history cleanup', error)
      }
    }
  }

  return startQueuedDownloads
}
