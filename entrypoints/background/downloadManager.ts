import { differenceBy, isArray, isUndefined, noop } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import {
  ACTIVE_DOWNLOAD_STATES,
  DOWNLOAD_ACTIONS,
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
  MAX_OUTSTANDING_DOWNLOADS,
  MAX_TERMINAL_RECORDS,
} from '~/features/downloads/constants'
import { DEFAULT_FILENAME_TEMPLATE } from '~/features/preferences/constants/filename'
import { buildFilename } from '~/features/preferences/utils/filename'
import { createVideoTitleResolver } from '~/features/video-title/utils/filename'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { StoredDownloadRecordSchema } from '~/schemas/download/record'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import {
  BlobSaveCancelledError,
  BlobSaveError,
} from '~/utils/download/blobSaveErrors'
import { resolveSavedFileInfo } from '~/utils/download/savedFile'
import { normalizeMediaId } from '~/utils/video/identity'
import { logger } from '../../utils/logger'
import { getFileKey } from './fileHistory'
import type {
  DownloadAction,
  DownloadRecord,
  DownloadRequest,
  DownloadState,
  DownloadStatus,
  EnqueueResult,
  HlsDownloadRequest,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { TaskUpdate } from '~/schemas/download/task'
import type { VideoTitlePreferences } from '~/schemas/preference/videoTitle'
import type { fileTasks } from './fileTasks'

interface TaskOwner {
  /**
   * Queue record managed by the task page.
   */
  id: number
  /**
   * Browser tab that owns the task.
   */
  tabId: number
}

interface EnqueueOptions {
  /**
   * Format explicitly confirmed for this bookmark batch only.
   */
  gifDownloadFormat?: DownloadPreferences['gifDownloadFormat']
  /**
   * Associates newly persisted queue entries, excluding reused tasks.
   */
  onReserved?: (records: DownloadRecord[]) => Promise<void>
  /**
   * Whether another completed download was explicitly confirmed.
   */
  force?: boolean
  /**
   * Original X tab used for HLS source lookup.
   */
  sourceTabId?: number
}

interface QueueAdmissionOptions extends EnqueueOptions {
  /**
   * Preserve the previous encoding on retry after a preference change.
   */
  retryFormat?: 'gif' | 'mp4'
  /**
   * Retain output settings without reattaching an acknowledged submission.
   */
  retryRecord?: DownloadRecord
  /**
   * Archive settings and media in the same order as the requests.
   */
  archive?: { settings: ArchiveTask['settings']; items: ArchiveMediaRecord[] }
}

/**
 * Subset of the browser download record used to reconcile an owned task.
 */
interface NativeDownload {
  /**
   * Browser download identifier returned by the native downloads API.
   */
  id: number
  /**
   * Native transfer state before paused and cancelled states are derived.
   */
  state:
    | typeof DOWNLOAD_STATES.inProgress
    | typeof DOWNLOAD_STATES.complete
    | typeof DOWNLOAD_STATES.interrupted
  /**
   * Number of bytes received by the browser so far.
   */
  bytesReceived: number
  /**
   * Expected byte count from the browser; negative values mean unknown.
   */
  totalBytes: number
  /**
   * Native filename, which may include a full path or a user-selected name.
   */
  filename?: string
  /**
   * Whether an otherwise active native transfer is paused.
   */
  paused?: boolean
  /**
   * Native interruption code, including USER_CANCELED for user cancellation.
   */
  error?: string
}

/**
 * Persistence and browser operations supplied by the background entry point.
 */
interface DownloadManagerPorts {
  /**
   * Session sources, authorization and execution for photos, covers and converted GIFs.
   */
  files?: typeof fileTasks
  openHls?: (
    request: HlsDownloadRequest,
    options: { id: number; sourceTabId: number; broadcastId?: string },
  ) => Promise<number>
  ownsHlsTab?: (owner: TaskOwner) => Promise<boolean>
  cancelHls?: (id: number) => Promise<void>
  /**
   * Reads persisted records for downloads owned by this extension.
   *
   * @returns The unvalidated stored value for normalization by the manager.
   * @throws When reading storage fails.
   */
  readRecords: () => Promise<unknown>
  /**
   * Replaces the persisted set of extension-owned download records.
   *
   * @param records - Complete snapshot of records to persist.
   * @returns A promise resolving when storage has accepted the snapshot.
   * @throws When writing storage fails.
   */
  writeRecords: (records: DownloadRecord[]) => Promise<void>
  /**
   * Reads the download settings used when a new transfer starts.
   *
   * @returns Preferences normalized by the storage adapter.
   * @throws When reading preferences fails.
   */
  readPreferences: () => Promise<DownloadPreferences>
  /**
   * Optional local policy for ordinary MP4 submissions.
   */
  readVideoTitlePreferences?: () => Promise<VideoTitlePreferences>
  /**
   * Starts a native browser download using the supplied save options.
   *
   * @param options - Validated media URL, filename, conflict policy, and save-dialog setting.
   * @param options.url - Validated HTTPS MP4 URL hosted on video.twimg.com.
   * @param options.filename - Safe MP4 basename requested for the download.
   * @param options.conflictAction - Policy that keeps existing files by choosing a unique name.
   * @param options.saveAs - Whether the browser should prompt for a save location.
   * @returns The browser identifier of the accepted download.
   * @throws When the browser rejects the download or the save dialog is cancelled.
   */
  download: (options: {
    /**
     * Validated HTTPS MP4 URL on video.twimg.com to download.
     */
    url: string
    /**
     * Safe MP4 basename requested for the new download.
     */
    filename: string
    /**
     * Requests a unique filename instead of overwriting an existing file.
     */
    conflictAction: 'uniquify'
    /**
     * Whether the browser should prompt for a save location.
     */
    saveAs: boolean
  }) => Promise<number>
  /**
   * Looks up a native browser download by its identifier.
   *
   * @param id - Browser download identifier to search for.
   * @param url - Original URL of the extension-owned transfer.
   * @returns Matching native records, or an empty array if ownership cannot be verified.
   * @throws When the browser search fails.
   */
  search: (id: number, url: string) => Promise<NativeDownload[]>
  /**
   * Requests cancellation of a native browser download.
   *
   * @param id - Browser download identifier to cancel.
   * @returns A promise resolving when the cancellation request is accepted.
   * @throws When the browser rejects the cancellation.
   */
  cancel: (id: number) => Promise<void>
  /**
   * Pauses a native transfer after ownership has been checked.
   *
   * @param id - Native download ID to pause.
   */
  pause: (id: number) => Promise<void>
  /**
   * Resumes a paused native transfer after a concurrency slot is available.
   *
   * @param id - Native download ID to resume.
   */
  resume: (id: number) => Promise<void>
}

/**
 * Maps a native record to the UI state, including missing, paused, and cancelled cases.
 *
 * @param item - Native record, or undefined if the browser no longer retains it.
 * @returns The normalized download state used by the extension UI.
 */
function resolveDownloadState(item?: NativeDownload): DownloadState {
  if (!item) {
    return DOWNLOAD_STATES.missing
  }

  if (item.paused && item.state !== DOWNLOAD_STATES.complete) {
    return DOWNLOAD_STATES.paused
  }

  if (
    item.state === DOWNLOAD_STATES.interrupted
    && item.error === 'USER_CANCELED'
  ) {
    return DOWNLOAD_STATES.cancelled
  }

  return item.state
}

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
  let records: DownloadRecord[] | undefined
  let needsPersist = false
  let nextQueueId = -Math.max(1, Date.now())
  let pendingOperations = Promise.resolve()
  const imageControllers = new Map<number, AbortController>()
  const files = ports.files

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
   * Check the expected extension page, including the job ID in an HLS route.
   *
   * @param record - Task bound to the browser tab.
   * @param tabId - Browser tab that may have navigated away.
   * @returns Whether the tab still hosts this task.
   */
  function ownsTaskTab(record: DownloadRecord, tabId: number) {
    const { request } = record

    return request.type === DOWNLOAD_MESSAGES.downloadHls
      ? ports.ownsHlsTab?.({ id: record.id, tabId })
      : files?.ownsTab(tabId, request.kind !== MEDIA_KINDS.animatedGif)
  }

  /**
   * Release a lost page without changing the outcome of a completed task.
   *
   * @param record - Task whose page can no longer report progress.
   */
  function detachTaskTab(record: DownloadRecord) {
    needsPersist ||= !isUndefined(record.taskTabId) || isOutstanding(record)
    delete record.taskTabId
    delete record.claimed
    delete record.gifPageId

    if (isOutstanding(record)) {
      record.state = DOWNLOAD_STATES.interrupted
      record.error = 'downloadFailed'
      delete record.progress
    }
  }

  /**
   * Loads validated owned records and recovers interrupted native-start handoffs.
   * An ambiguous handoff requires explicit retry to prevent duplicate downloads.
   *
   * @returns Mutable records owned exclusively by the serialized controller.
   */
  async function loadDownloadRecords(): Promise<DownloadRecord[]> {
    if (records) {
      return records
    }

    const stored = await ports.readRecords()
    const seenIds = new Set<number>()

    records = isArray(stored)
      ? stored.flatMap(value => {
          const parsed = v.safeParse(StoredDownloadRecordSchema, value)

          if (!parsed.success || seenIds.has(parsed.output.id)) {
            needsPersist = true

            return []
          }

          const { starting, ...record } = parsed.output
          const { id } = record

          seenIds.add(id)

          const state =
            record.state
            ?? (id >= 0
              ? DOWNLOAD_STATES.inProgress
              : DOWNLOAD_STATES.interrupted)

          const interrupted =
            id < 0
            && (starting
              || (state === DOWNLOAD_STATES.inProgress
                && record.request.type === DOWNLOAD_MESSAGES.downloadVideo))

          if (
            starting
            || interrupted
            || !record.state
            || (id < 0 && !record.queueId)
          ) {
            needsPersist = true
          }

          return [
            {
              ...record,
              queueId: record.queueId ?? (id < 0 ? id : undefined),
              state: interrupted ? DOWNLOAD_STATES.interrupted : state,
              error: starting && id < 0 ? 'START_INTERRUPTED' : record.error,
              displayFilename: record.displayFilename?.split(/[\\/]/).at(-1),
            } satisfies DownloadRecord,
          ]
        })
      : []

    for (const record of records) {
      const { request, taskTabId, state } = record

      if (request.type === DOWNLOAD_MESSAGES.downloadVideo) {
        continue
      }

      if (
        request.type === DOWNLOAD_MESSAGES.downloadHls
        && state !== DOWNLOAD_STATES.inProgress
      ) {
        needsPersist ||= !isUndefined(taskTabId)
        delete record.taskTabId
        continue
      }

      if (
        request.type === FILE_JOB_MESSAGES.fileTask
        && request.kind !== MEDIA_KINDS.animatedGif
      ) {
        // A native save may have started before shutdown. Require explicit retry.
        if (
          (state !== DOWNLOAD_STATES.queued && state !== DOWNLOAD_STATES.paused)
          || !record.fileKey
        ) {
          detachTaskTab(record)
          continue
        }

        if (isUndefined(taskTabId)) {
          continue
        }
      }

      if (isUndefined(taskTabId) || !(await ownsTaskTab(record, taskTabId))) {
        detachTaskTab(record)
      }
    }

    return records
  }

  /**
   * Persists an isolated snapshot, including every queued and paused task.
   *
   * @returns Completion of the storage write.
   */
  async function persist() {
    needsPersist = true
    await ports.writeRecords(structuredClone(records ?? []))
    needsPersist = false
  }

  /**
   * Reconciles tracked native downloads without inspecting unrelated browser items.
   * Terminal snapshots remain history even after browser history is erased.
   *
   * @param id - Optional event ID; terminal records only need native reads when changed.
   * @returns Completion of native-state reconciliation.
   */
  async function reconcile(id?: number) {
    const owned = await loadDownloadRecords()

    for (const record of owned) {
      if (
        record.id < 0
        || record.request.type !== DOWNLOAD_MESSAGES.downloadVideo
        || (isUndefined(id) ? !isOutstanding(record) : record.id !== id)
      ) {
        continue
      }

      const [item] = await ports.search(record.id, record.request.url)

      if (!item) {
        if (isOutstanding(record)) {
          record.state = DOWNLOAD_STATES.missing
          needsPersist = true
        }

        continue
      }

      const state = resolveDownloadState(item)

      const next =
        record.state === DOWNLOAD_STATES.queued
        && state === DOWNLOAD_STATES.paused
          ? DOWNLOAD_STATES.queued
          : state
      const error = state === DOWNLOAD_STATES.paused ? undefined : item.error
      const { filename, savedPath } = resolveSavedFileInfo(
        record.filename,
        item.filename,
      )

      // Byte counters are live progress. Store them with the next durable change.
      if (
        record.state !== next
        || record.error !== error
        || record.displayFilename !== filename
        || (state === DOWNLOAD_STATES.complete
          && record.savedPath !== savedPath)
      ) {
        needsPersist = true
      }

      record.state = next
      record.bytesReceived = item.bytesReceived
      record.totalBytes = item.totalBytes
      record.error = error
      record.displayFilename = filename
      record.savedPath =
        state === DOWNLOAD_STATES.complete ? savedPath : undefined
    }
  }

  /**
   * Identifies transfers that must remain available for queue management.
   *
   * @param record - Tracked download or queue entry.
   * @returns Whether it is queued, transferring, or paused.
   */
  function isOutstanding(record: DownloadRecord) {
    return (
      record.state !== undefined
      && ACTIVE_DOWNLOAD_STATES.includes(record.state)
    )
  }

  function allocateQueueId(owned: DownloadRecord[]) {
    // A queue ID still accepts actions after its task receives a native ID.
    while (
      owned.some(
        record => record.id === nextQueueId || record.queueId === nextQueueId,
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
    const owned = records ?? []
    const terminal = owned.filter(
      record => !isOutstanding(record) && !record.archiveRefs?.length,
    )

    if (terminal.length <= MAX_TERMINAL_RECORDS) {
      return false
    }

    const removed = terminal.slice(0, -MAX_TERMINAL_RECORDS)

    records = differenceBy(owned, removed, record => record)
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

    let update: TaskUpdate
    let size: DownloadRecord['imageSize']

    try {
      const result = await files.downloadImage(request, {
        filenameTemplate: record.filenameTemplate ?? DEFAULT_FILENAME_TEMPLATE,
        saveAs: record.saveAs ?? false,
        directory: record.directory,
        signal: controller.signal,
        onSaving() {
          if (!controller.signal.aborted) {
            record.progress = { phase: DOWNLOAD_PHASES.saving }
          }
        },
        onProgress(received, total) {
          if (!controller.signal.aborted) {
            record.bytesReceived = received
            record.totalBytes = total
          }
        },
      })

      size = result.size
      update = {
        state: DOWNLOAD_STATES.complete,
        filename: result.filename,
        savedId: result.savedId,
        savedPath: result.savedPath,
        bytes: result.bytes,
      }
    } catch (error) {
      update =
        error instanceof BlobSaveCancelledError || controller.signal.aborted
          ? { state: DOWNLOAD_STATES.cancelled }
          : {
              state: DOWNLOAD_STATES.interrupted,
              error:
                error instanceof BlobSaveError
                  ? 'imageSaveFailed'
                  : error instanceof Error
                      && error.message === 'imagePermissionDenied'
                    ? error.message
                    : 'imageFailed',
            }
    }

    await runSerially(async () => {
      if (imageControllers.get(record.id) !== controller) {
        return
      }

      imageControllers.delete(record.id)
      record.imageSize = size
      await finishTask(record, update)
    })
  }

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

  /**
   * Fills available transfer slots from the persisted FIFO queue.
   * A persisted handoff marker prevents automatic duplication after worker termination.
   *
   * @param concurrency - Limit already read during admission, when available.
   * @returns Completion of currently eligible native starts.
   */
  async function startQueuedDownloads(concurrency?: number) {
    const owned = await loadDownloadRecords()
    const queued = owned.filter(
      record => record.state === DOWNLOAD_STATES.queued,
    )

    if (queued.length && isUndefined(concurrency)) {
      try {
        concurrency = (await ports.readPreferences()).concurrency
      } catch (error) {
        log.warn('Could not read the download queue limit', error)
      }
    }

    let inProgressCount = owned.filter(
      record => record.state === DOWNLOAD_STATES.inProgress,
    ).length

    for (const record of queued) {
      if (isUndefined(concurrency) || inProgressCount >= concurrency) {
        break
      }

      if (record.request.type === FILE_JOB_MESSAGES.fileTask) {
        if (record.request.kind === MEDIA_KINDS.animatedGif) {
          if (
            !record.claimed
            || owned.some(
              item =>
                item.request.type === FILE_JOB_MESSAGES.fileTask
                && item.request.kind === MEDIA_KINDS.animatedGif
                && item.state === DOWNLOAD_STATES.inProgress,
            )
          ) {
            continue
          }
        } else if (!isUndefined(record.taskTabId)) {
          continue
        }
      }

      if (
        record.request.type === DOWNLOAD_MESSAGES.downloadHls
        && owned.some(
          item =>
            item.request.type === DOWNLOAD_MESSAGES.downloadHls
            && item.state === DOWNLOAD_STATES.inProgress,
        )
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
          const previous = owned.find(item => item.id === nativeId)

          if (previous) {
            // Firefox can assign a previous session's native ID to a new transfer.
            previous.id = previous.queueId ?? allocateQueueId(owned)

            if (isOutstanding(previous)) {
              previous.state = DOWNLOAD_STATES.missing
            }
          }

          record.id = nativeId
        }

        record.state = DOWNLOAD_STATES.inProgress
        record.error = undefined
        inProgressCount++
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

  /**
   * Admits requests after active deduplication and completed-download checks.
   *
   * @param requests - Validated requests in FIFO order.
   * @param options - Confirmation, source tab, retry format, and archive settings.
   * @returns Ordered results paired with both post and media identifiers.
   */
  async function enqueue(
    requests: DownloadRequest[],
    options: QueueAdmissionOptions,
  ) {
    const {
      force = false,
      sourceTabId,
      retryFormat,
      retryRecord,
      archive,
    } = options

    await reconcile()
    pruneHistory()
    const owned = await loadDownloadRecords()
    const preferences = {
      ...(await ports.readPreferences()),
      ...archive?.settings,
      ...(options.gifDownloadFormat
        ? { gifDownloadFormat: options.gifDownloadFormat }
        : {}),
    }

    if (retryRecord?.directory) {
      preferences.filenameTemplate =
        retryRecord.filenameTemplate ?? preferences.filenameTemplate
      preferences.saveAs = retryRecord.saveAs ?? preferences.saveAs
    }

    let resolveTitle: ReturnType<typeof createVideoTitleResolver> | undefined

    if (
      !archive
      && !retryRecord
      && requests.some(
        item =>
          item.type === DOWNLOAD_MESSAGES.downloadVideo
          && item.kind !== MEDIA_KINDS.animatedGif
          && item.videoTitleContext,
      )
    ) {
      try {
        const policy = await ports.readVideoTitlePreferences?.()

        if (policy?.enabled) {
          resolveTitle = createVideoTitleResolver(policy)
        }
      } catch {
        // Storage and model failures leave the regular template in effect.
      }
    }

    const added = new Set<DownloadRecord>()
    let outstandingCount = owned.filter(isOutstanding).length
    const images = new Map<number, ImageDownloadRequest>()
    const gifs = new Map<number, DownloadRequest>()
    const entries: {
      request: DownloadRequest
      record?: DownloadRecord
      error?: string
    }[] = []

    for (const [index, submitted] of requests.entries()) {
      let request = submitted
      let titleFilename: string | undefined

      if (submitted.type === DOWNLOAD_MESSAGES.downloadVideo) {
        // Never retain the post preview in records, file tasks or responses.
        const { videoTitleContext, ...identity } = submitted

        request = identity

        if (
          submitted.kind !== MEDIA_KINDS.animatedGif
          && !retryRecord?.directory
        ) {
          if (
            retryRecord
            && /^[^\\/<>:"|?*\p{Cc}]+\.mp4$/iu.test(retryRecord.filename)
            && !retryRecord.filename.includes('..')
          ) {
            titleFilename = retryRecord.filename
          } else if (videoTitleContext && resolveTitle) {
            try {
              titleFilename = resolveTitle(submitted)?.filename
            } catch {
              // A single malformed post must not interrupt its batch.
            }
          }
        }
      }

      const item = archive?.items[index]
      const directory = item?.directory ?? retryRecord?.directory
      const broadcastId = item?.broadcastId ?? retryRecord?.broadcastId
      const archiveKey = item?.key ?? retryRecord?.archiveKey
      const gif =
        request.kind === MEDIA_KINDS.animatedGif
        && (retryFormat ?? preferences.gifDownloadFormat) === 'gif'

      if ((gif || request.type === DOWNLOAD_MESSAGES.downloadImage) && !files) {
        entries.push({ request, error: 'actionFailed' })
        continue
      }

      const key =
        gif || request.type === DOWNLOAD_MESSAGES.downloadImage
          ? await getFileKey(request)
          : undefined
      const filename =
        titleFilename
        ?? (directory ?? '')
          + buildFilename(request, preferences.filenameTemplate, {
            dimensions:
              request.type === DOWNLOAD_MESSAGES.downloadHls
                ? request.rendition
                : undefined,
            extension: gif
              ? 'gif'
              : request.type === DOWNLOAD_MESSAGES.downloadImage
                ? 'jpg'
                : 'mp4',
          })
      const matching = owned.filter(record => {
        const previous = record.request

        if (record.broadcastId !== broadcastId) {
          return false
        }

        // Archive receipts describe one output, even when another task is
        // already downloading the same media into a different destination.
        if (
          directory
          && (record.directory !== directory
            || record.archiveKey !== archiveKey
            || record.filenameTemplate !== preferences.filenameTemplate
            || record.saveAs !== preferences.saveAs
            || record.filename !== filename)
        ) {
          return false
        }

        if (directory || record.directory) {
          if (request.type === DOWNLOAD_MESSAGES.downloadHls) {
            return (
              previous.type === DOWNLOAD_MESSAGES.downloadHls
              && previous.mediaId === request.mediaId
              && previous.quality === request.quality
              && previous.rendition?.width === request.rendition?.width
              && previous.rendition?.height === request.rendition?.height
              && previous.rendition?.bitrate === request.rendition?.bitrate
            )
          }

          if (
            !key
            && request.type === DOWNLOAD_MESSAGES.downloadVideo
            && (previous.type !== DOWNLOAD_MESSAGES.downloadVideo
              || previous.url !== request.url)
          ) {
            return false
          }
        }

        if (key) {
          return (
            previous.type === FILE_JOB_MESSAGES.fileTask
            && previous.kind === request.kind
            && record.fileKey === key
          )
        }

        if (
          previous.type === FILE_JOB_MESSAGES.fileTask
          || request.type === DOWNLOAD_MESSAGES.downloadImage
        ) {
          return false
        }

        const mediaId = normalizeMediaId(request.mediaId)
        const previousId = normalizeMediaId(previous.mediaId)

        if (mediaId && previousId) {
          // Active progress belongs to its own post. A completed file can
          // also be recognized when another author shares the same video.
          return (
            previousId === mediaId
            && (previous.postId === request.postId
              || record.state === DOWNLOAD_STATES.complete)
          )
        }

        return (
          previous.postId === request.postId
          && previous.mediaIndex === request.mediaIndex
        )
      })
      const matchingRecord = matching.find(isOutstanding)

      if (matchingRecord) {
        if (item?.submission) {
          matchingRecord.archiveRefs = [
            ...(matchingRecord.archiveRefs ?? []),
            item.submission,
          ]
        } else if (matchingRecord.archiveOwned) {
          matchingRecord.archiveOwned = false
        }

        entries.push({ request, record: matchingRecord })
        continue
      }

      if (
        !force
        && (matching.some(record => record.state === DOWNLOAD_STATES.complete)
          || (!directory
            && key
            && (await files?.hasLegacyDownload(request, key).catch(error => {
              log.warn('Could not read legacy file history', error)

              return false
            }))))
      ) {
        entries.push({ request, error: 'duplicateDownload' })
        continue
      }

      if (outstandingCount >= MAX_OUTSTANDING_DOWNLOADS) {
        entries.push({ request, error: 'queueFull' })
        continue
      }

      const id = allocateQueueId(owned)
      let identity: DownloadRecord['request']

      if (request.type === DOWNLOAD_MESSAGES.downloadImage || gif) {
        identity = {
          type: FILE_JOB_MESSAGES.fileTask,
          kind:
            request.type === DOWNLOAD_MESSAGES.downloadImage
              ? request.kind
              : MEDIA_KINDS.animatedGif,
          postId: request.postId,
          mediaIndex: request.mediaIndex,
          author: request.author,
          createdAt: request.createdAt,
          mediaId: request.mediaId,
        }

        if (request.type === DOWNLOAD_MESSAGES.downloadImage) {
          images.set(id, request)
        } else {
          gifs.set(id, request)
        }
      } else {
        identity = request
      }

      const record: DownloadRecord = {
        id,
        queueId: id,
        request: identity,
        ...(key ? { fileKey: key } : {}),
        ...(key || directory || request.type === DOWNLOAD_MESSAGES.downloadHls
          ? { filenameTemplate: preferences.filenameTemplate }
          : {}),
        ...(item?.submission
          ? {
              archiveRefs: [item.submission],
              archiveOwned: true,
            }
          : {}),
        filename,
        ...(directory ? { directory, archiveKey } : {}),
        ...(request.type === DOWNLOAD_MESSAGES.downloadHls
          ? { sourceTabId, broadcastId }
          : {}),
        saveAs: preferences.saveAs,
        startedAt: Date.now(),
        state: DOWNLOAD_STATES.queued,
        bytesReceived: 0,
        totalBytes: -1,
      }

      owned.push(record)
      added.add(record)
      outstandingCount++

      entries.push({ request, record })
    }

    try {
      await persist()
    } catch (error) {
      records = owned.filter(record => !added.has(record))

      throw error
    }

    // History storage failures must not strand admitted queue entries.
    await options
      .onReserved?.([...added])
      .catch(error => log.warn('Could not link visits', error))

    // Reserve the whole batch in submission order before opening any task surface.
    async function prepareGroup(
      group: Map<number, DownloadRequest>,
      prepare: () => Promise<number | undefined>,
    ) {
      if (!group.size) {
        return
      }

      const tasks = [...added].filter(record => group.has(record.id))

      try {
        const tabId = await prepare()

        for (const task of tasks) {
          task.taskTabId = tabId

          if (group === images && !isUndefined(tabId)) {
            task.progress = { phase: DOWNLOAD_PHASES.permission }
          }
        }
      } catch {
        for (const task of tasks) {
          task.state = DOWNLOAD_STATES.interrupted
          task.error = 'actionFailed'
        }
      }
    }

    if (files && (images.size || gifs.size)) {
      await prepareGroup(images, async () => {
        await files.storeImageRequests(images)

        if (await files.hasImagePermission()) {
          return
        }

        const waiting = owned.find(
          item =>
            item.request.type === FILE_JOB_MESSAGES.fileTask
            && item.request.kind !== MEDIA_KINDS.animatedGif
            && item.state === DOWNLOAD_STATES.queued
            && item.progress?.phase === DOWNLOAD_PHASES.permission
            && !isUndefined(item.taskTabId),
        )

        return waiting?.taskTabId ?? files.openImageAccessPage()
      })
      await prepareGroup(gifs, () =>
        files.openGifJobPage(
          gifs,
          preferences,
          archive || retryRecord?.directory
            ? [...added]
                .filter(record => gifs.has(record.id))
                .map(record => record.directory ?? '')
            : undefined,
        ),
      )
      await persist()
    }

    await startQueuedDownloads(preferences.concurrency)

    return entries.map(({ request, record, error }) => ({
      postId: request.postId,
      mediaIndex: request.mediaIndex,
      result: (error
        ? { ok: false, error }
        : record && isOutstanding(record)
          ? { ok: true, downloadId: record.id }
          : {
              ok: false,
              error: record?.error ?? 'downloadFailed',
            }) satisfies EnqueueResult,
    }))
  }

  /**
   * Starts or queues one media item with explicit completed-download confirmation.
   *
   * @param request - Validated media request.
   * @param options - Repeat download confirmation and source tab for HLS lookup.
   * @returns The accepted queue/native ID or a structured admission failure.
   */
  function enqueueDownload(
    request: DownloadRequest,
    options: EnqueueOptions = {},
  ): Promise<EnqueueResult> {
    return runSerially(async () => {
      try {
        return (
          (await enqueue([request], options))[0]?.result ?? {
            ok: false,
            error: 'downloadFailed',
          }
        )
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'downloadFailed',
        }
      }
    })
  }

  /**
   * Admits a cross-post batch atomically before starting eligible transfers.
   *
   * @param requests - Validated unique post and media pairs.
   * @param options - Repeat download confirmation and source tab for HLS lookup.
   * @returns Results in input order, including queued IDs and individual failures.
   */
  function enqueueBatch(
    requests: DownloadRequest[],
    options: EnqueueOptions = {},
  ) {
    return runSerially(() => enqueue(requests, options))
  }

  /**
   * Reconciles browser byte counters and includes in-memory image progress.
   *
   * @returns An isolated queue snapshot for account-scoped history lookups.
   */
  function getHistorySnapshot() {
    return runSerially(async () => {
      await reconcile()

      if (needsPersist) {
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

      if (needsPersist) {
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
   * Change one task inside the serialization lock. Dispatch only after every
   * target of an archive operation has been updated.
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

  function controlArchive(
    submissions: Set<string>,
    action: Exclude<DownloadAction, typeof DOWNLOAD_ACTIONS.retry>,
  ) {
    return runSerially(async () => {
      await reconcile()

      for (const record of await loadDownloadRecords()) {
        const refs = record.archiveRefs

        if (
          !record.archiveOwned
          || !refs?.length
          || !refs.every(ref => submissions.has(ref))
          || !isOutstanding(record)
        ) {
          continue
        }

        try {
          if (!(await controlRecord(record, action, true))) {
            needsPersist = true
          }
        } catch (error) {
          log.warn('Could not control archive download', error)
        }
      }

      if (needsPersist) {
        await persist()
      }

      await startQueuedDownloads()
    })
  }

  /**
   * Changes one owned download or retries it with a recaptured source.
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
      const owned = await loadDownloadRecords()
      const record = owned.find(item => item.id === id || item.queueId === id)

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
          || !canRetryGif(record, owned)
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
   * Removes only terminal extension history without erasing browser files or history.
   *
   * @param ids - Optional selected record IDs; omission clears all terminal records.
   * @param includeLegacy - The user confirmed an unfiltered bulk cleanup.
   * @returns Number of removed records.
   */
  function clearHistory(ids?: number[], includeLegacy = false) {
    return runSerially(async () => {
      await reconcile()
      const owned = await loadDownloadRecords()
      const selected = ids ? new Set(ids) : undefined
      const retained = owned.filter(
        record =>
          isOutstanding(record)
          || !!record.archiveRefs?.length
          || (selected
            && !selected.has(record.id)
            && (isUndefined(record.queueId) || !selected.has(record.queueId))),
      )

      records = retained

      try {
        await persist()
      } catch (error) {
        records = owned

        throw error
      }

      const removed = owned.filter(record => !retained.includes(record))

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
      const owned = await loadDownloadRecords()

      if (!isUndefined(id) && !owned.some(record => record.id === id)) {
        return
      }

      await reconcile(id)

      if (needsPersist) {
        await persist()
      }

      await startQueuedDownloads()
    })
  }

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

  function handleImageAccessGranted(tabId: number) {
    return runSerially(async () => {
      if (!(await files?.hasImagePermission())) {
        return false
      }

      const owned = await loadDownloadRecords()

      for (const item of owned) {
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

  function canRetryGif(record: DownloadRecord, owned: DownloadRecord[]) {
    return (
      owned.filter(isOutstanding).length < MAX_OUTSTANDING_DOWNLOADS
      && !owned.some(
        item =>
          item.fileKey
          && item.fileKey === record.fileKey
          && isOutstanding(item),
      )
    )
  }

  /**
   * A reload replaces all claims in this tab before any new starts. An old
   * save may already have reached the browser, so require an explicit retry.
   */
  function bindGifPage(tabId: number, pageId: string, release = false) {
    return runSerially(async () => {
      let changed = false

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

        changed = true
        record.gifPageId = release ? undefined : pageId
        delete record.claimed

        if (record.state === DOWNLOAD_STATES.inProgress) {
          record.state = DOWNLOAD_STATES.interrupted
          record.error = 'downloadFailed'
          delete record.progress
        }
      }

      if (changed) {
        await persist()
        await startQueuedDownloads()
      }

      return changed
    })
  }

  function markGifReady({
    id,
    tabId,
    pageId,
    retry,
  }: TaskOwner & { pageId: string; retry: boolean }) {
    return runSerially(async () => {
      const owned = await loadDownloadRecords()
      const record = owned.find(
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
        if (!canRetryGif(record, owned)) {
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

  // Hold terminal records until the separate archive transaction acknowledges each submission.
  function getArchiveSnapshot() {
    return runSerially(async () => {
      const owned = await loadDownloadRecords()

      return {
        outstanding: owned.filter(isOutstanding).length,
        records: structuredClone(
          owned.filter(record => record.archiveRefs?.length),
        ),
      }
    })
  }

  function acknowledgeArchiveSubmissions(submissions: Set<string>) {
    return runSerially(async () => {
      for (const record of await loadDownloadRecords()) {
        if (!record.archiveRefs) {
          continue
        }

        record.archiveRefs = record.archiveRefs.filter(
          id => !submissions.has(id),
        )

        if (!record.archiveRefs.length) {
          delete record.archiveRefs
        }
      }

      pruneHistory()
      await persist()
    })
  }

  function enqueueArchive(
    task: ArchiveTask,
    items: ArchiveMediaRecord[],
    requests: DownloadRequest[],
  ) {
    return runSerially(() =>
      enqueue(requests, {
        force: items.every(item => item.force),
        sourceTabId: task.tabId,
        archive: { settings: task.settings, items },
      }),
    )
  }

  return {
    getHistorySnapshot,
    getArchiveSnapshot,
    acknowledgeArchiveSubmissions,
    enqueueArchive,
    controlArchive,
    findRetrySource,
    claimHls,
    updateTask,
    bindGifPage,
    markGifReady,
    handleImageAccessGranted,
    retryFile,
    releaseTab,
    enqueueDownload,
    list,
    performAction,
    enqueueBatch,
    clearHistory,
    refresh,
  }
}
