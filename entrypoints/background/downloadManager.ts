import { differenceBy, isUndefined, noop } from '@ntnyq/utils'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { normalizeMediaId } from '~/utils/video/identity'
import { logger } from '../../utils/logger'
import { createDownloadActions } from './downloads/actions'
import { createDownloadAdmission } from './downloads/admission'
import { createArchiveDownloads } from './downloads/archive'
import { createDownloadControl } from './downloads/control'
import { getExpiredDownloads, partitionHistory } from './downloads/history'
import { transferImage } from './downloads/imageTransfer'
import { createQueueDispatcher } from './downloads/queue'
import { createDownloadRecordStore } from './downloads/recordStore'
import { createTaskPageHandlers } from './downloads/taskPages'
import type {
  DownloadRecord,
  DownloadStatus,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { TaskUpdate } from '~/schemas/download/task'
import type { DownloadManagerPorts } from './downloads/types'

/**
 * Logger for native transfer management and queue reconciliation.
 */
const log = logger.withTag('downloads')

/**
 * Creates a durable queue with serialized mutations and extension-owned history.
 * Native download calls are serialized so save dialogs never overlap.
 *
 * @param ports - Persistence, preference, and native browser operations.
 * @returns Queue admission, management, reconciliation, and history operations.
 */
export function createDownloadManager(ports: DownloadManagerPorts) {
  const recordStore = createDownloadRecordStore(ports)
  const {
    loadDownloadRecords,
    persist,
    reconcile,
    ownsTaskTab,
    detachTaskTab,
  } = recordStore
  let nextQueueId = -Math.max(1, Date.now())
  let pendingOperations = Promise.resolve()
  const imageControllers = new Map<number, AbortController>()
  const files = ports.files
  const controlRecord = createDownloadControl(ports, imageControllers)

  /**
   * Serializes state changes, including events raised during native API calls.
   *
   * @param operation - Queue mutation or consistent read to perform.
   * @returns The result without letting a failure block subsequent operations.
   */
  function runSerially<T>(operation: () => Promise<T>): Promise<T> {
    const result = pendingOperations.then(operation)

    pendingOperations = result.then(noop).catch(noop)

    return result
  }

  /**
   * Reserve monotonically decreasing IDs even when a worker restarts at the same time.
   * @param downloadRecords - Current download history.
   * @param usedIds - Existing native and queue IDs indexed once for a batch.
   * @returns A negative ID distinct from all earlier assignments.
   */
  function allocateQueueId(
    downloadRecords: DownloadRecord[],
    usedIds?: Set<number>,
  ) {
    // A queue ID still accepts actions after its task receives a native ID.
    while (
      usedIds
        ? usedIds.has(nextQueueId)
        : downloadRecords.some(
            record =>
              record.id === nextQueueId || record.queueId === nextQueueId,
          )
    ) {
      nextQueueId--
    }

    return nextQueueId--
  }

  /**
   * Bounds retained terminal history while preserving every manageable task.
   *
   * @returns Whether the record set changed.
   */
  function pruneHistory() {
    const downloadRecords = recordStore.records ?? []
    const removed = getExpiredDownloads(downloadRecords)

    if (!removed.length) {
      return false
    }

    recordStore.records = differenceBy(
      downloadRecords,
      removed,
      record => record,
    )
    removeImageSources(removed)

    return true
  }

  function removeImageSources(removed: DownloadRecord[]) {
    const ids = removed
      .filter(
        item =>
          item.request.type === FILE_JOB_MESSAGES.fileTask
          && item.request.kind !== MEDIA_KINDS.animatedGif,
      )
      .map(item => item.id)

    files
      ?.removeImageRequests(ids)
      .catch(error => log.warn('Could not release image sources', error))
  }

  /**
   * Fetch and save outside the mutation lock so actions can interrupt either phase.
   *
   * @param record - Queue entry that tracks progress and supplies save preferences.
   * @param request - Photo or poster to fetch.
   * @param controller - Cancels the transfer or the subsequent save.
   */
  async function runImage(
    record: DownloadRecord,
    request: ImageDownloadRequest,
    controller: AbortController,
  ) {
    if (!files) {
      return
    }

    const { update, size } = await transferImage(
      files,
      record,
      request,
      controller.signal,
    )

    await runSerially(async () => {
      if (imageControllers.get(record.id) !== controller) {
        return
      }

      imageControllers.delete(record.id)
      record.imageSize = size
      await finishTask(record, update)
    })
  }

  /**
   * Keep the controller registered until the matching transfer settles or is cancelled.
   * @param record - Queued image with a source in session storage.
   */
  async function startImage(record: DownloadRecord) {
    if (!files) {
      throw new Error('actionFailed')
    }

    const request = await files.readImageRequest(record)

    if (!request) {
      throw new Error('sourceUnavailable')
    }

    const controller = new AbortController()

    imageControllers.set(record.id, controller)
    record.progress = {
      phase: DOWNLOAD_PHASES.fetching,
      completed: 0,
      total: 0,
    }
    runImage(record, request, controller).catch(error =>
      log.warn('Could not finalize image task', error),
    )
  }

  const startQueuedDownloads = createQueueDispatcher({
    ports,
    loadDownloadRecords,
    persist,
    startImage,
    allocateQueueId,
    pruneHistory,
  })

  const operations = {
    recordStore,
    runSerially,
    pruneHistory,
    startQueuedDownloads,
  }
  const { enqueue, enqueueBatch, enqueueDownload } = createDownloadAdmission({
    ...operations,
    ports,
    allocateQueueId,
  })
  const actions = { ...operations, enqueue, controlRecord }
  const archive = createArchiveDownloads(actions)
  const downloads = createDownloadActions({ ...actions, files })

  /**
   * Reconciles browser byte counters and includes in-memory image progress.
   *
   * @returns An isolated queue snapshot for account-scoped history lookups.
   */
  function getHistorySnapshot() {
    return runSerially(async () => {
      await reconcile()

      if (recordStore.needsPersist) {
        await persist()
      }

      return structuredClone(await loadDownloadRecords())
    })
  }

  /**
   * Lists searchable history and queue progress, optionally for a single post.
   *
   * @param postId - Optional post filter; omission lists every owned task.
   * @returns Newest-first statuses with retained author, post, and creation metadata.
   */
  function list(postId?: string): Promise<DownloadStatus[]> {
    return runSerially(async () => {
      await reconcile()

      if (recordStore.needsPersist) {
        await persist()
      }

      await startQueuedDownloads()

      return (await loadDownloadRecords())
        .filter(record => !postId || record.request.postId === postId)
        .map(record => ({
          id: record.id,
          postId: record.request.postId,
          mediaIndex: record.request.mediaIndex,
          ...(record.request.type === FILE_JOB_MESSAGES.fileTask
            ? {
                format:
                  record.request.kind === MEDIA_KINDS.animatedGif
                    ? ('gif' as const)
                    : ('image' as const),
                ...(record.request.kind === MEDIA_KINDS.animatedGif
                  ? {}
                  : {
                      imageKind: record.request.kind,
                      imageSize: record.imageSize,
                    }),
                progress: record.progress,
              }
            : {}),
          ...(record.request.type === DOWNLOAD_MESSAGES.downloadHls
            ? { format: 'hls' as const, progress: record.progress }
            : {}),
          ...(normalizeMediaId(record.request.mediaId)
            ? { mediaId: normalizeMediaId(record.request.mediaId) }
            : {}),
          author: record.request.author,
          createdAt: record.request.createdAt,
          startedAt: record.startedAt ?? 0,
          filename: record.displayFilename || record.filename,
          state: record.state ?? DOWNLOAD_STATES.missing,
          bytesReceived: record.bytesReceived ?? 0,
          totalBytes: record.totalBytes ?? -1,
          ...(record.error ? { error: record.error } : {}),
        }))
        .reverse()
    })
  }

  /**
   * Removes only terminal extension history without erasing browser files or history.
   *
   * @param ids - Optional selected record IDs; omission clears all terminal records.
   * @param includeLegacy - The user confirmed an unfiltered bulk cleanup.
   * @returns Number of removed records.
   */
  function clearHistory(ids?: number[], includeLegacy = false) {
    return runSerially(async () => {
      await reconcile()
      const downloadRecords = await loadDownloadRecords()
      const { retained, removed } = partitionHistory(downloadRecords, ids)

      recordStore.records = retained

      try {
        await persist()
      } catch (error) {
        recordStore.records = downloadRecords

        throw error
      }

      removeImageSources(removed)
      await files?.clearLegacyDownloads(
        removed.filter(item => item.state === DOWNLOAD_STATES.complete),
        isUndefined(ids) || (includeLegacy && ids.length > 0),
      )

      return removed.length
    })
  }

  /**
   * Recovers persisted tasks or advances the queue after owned native state changes.
   *
   * @param id - Optional native event ID; unrelated downloads are ignored.
   * @returns Completion of reconciliation, persistence, and queue dispatch.
   */
  function refresh(id?: number) {
    return runSerially(async () => {
      const downloadRecords = await loadDownloadRecords()

      if (
        !isUndefined(id)
        && !downloadRecords.some(record => record.id === id)
      ) {
        return
      }

      await reconcile(id)

      if (recordStore.needsPersist) {
        await persist()
      }

      await startQueuedDownloads()
    })
  }

  const taskPages = createTaskPageHandlers({
    runSerially,
    loadDownloadRecords,
    persist,
    startQueuedDownloads,
    ownsTaskTab,
    detachTaskTab,
    finishTask,
    files,
  })

  /**
   * Commit a terminal task and free its slot before scheduling more downloads.
   */
  async function finishTask(
    record: DownloadRecord,
    update: Exclude<TaskUpdate, { state: typeof DOWNLOAD_STATES.inProgress }>,
  ) {
    delete record.claimed
    delete record.progress
    record.state = update.state

    if (update.state === DOWNLOAD_STATES.complete) {
      record.displayFilename = update.filename
      record.savedId = update.savedId
      record.savedPath = update.savedPath
      record.bytesReceived = update.bytes
      record.totalBytes = update.bytes
      removeImageSources([record])

      if (record.request.type === FILE_JOB_MESSAGES.fileTask) {
        await files
          ?.clearLegacyDownloads([record])
          .catch(error => log.warn('Could not retire legacy download', error))
      }
    } else {
      record.error =
        update.state === DOWNLOAD_STATES.cancelled
          ? 'USER_CANCELED'
          : update.error
    }

    await persist()
    await startQueuedDownloads()
  }

  return {
    getHistorySnapshot,
    ...archive,
    ...downloads,
    ...taskPages,
    enqueueDownload,
    list,

    enqueueBatch,
    clearHistory,
    refresh,
  }
}
