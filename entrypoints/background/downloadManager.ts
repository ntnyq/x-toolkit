import { differenceBy, isArray, isUndefined, noop } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_ACTIONS,
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
  MAX_OUTSTANDING_DOWNLOADS,
} from '~/features/downloads/constants'
import { buildFilename } from '~/features/preferences/utils/filename'
import { createVideoTitleResolver } from '~/features/video-title/utils/filename'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { StoredDownloadRecordSchema } from '~/schemas/download/record'
import { FILE_JOB_ACTIONS } from '~/schemas/fileJob/actions'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { normalizeMediaId } from '~/utils/video/identity'
import { logger } from '../../utils/logger'
import { createDownloadControl } from './downloads/control'
import {
  getExpiredDownloads,
  isOutstanding,
  partitionHistory,
} from './downloads/history'
import { transferImage } from './downloads/imageTransfer'
import { createDownloadMatcher } from './downloads/matching'
import { createQueueDispatcher } from './downloads/queue'
import { reconcileDownloads } from './downloads/reconciliation'
import { canRetryGif, createTaskPageHandlers } from './downloads/taskPages'
import { getFileKey } from './fileHistory'
import type {
  DownloadAction,
  DownloadRecord,
  DownloadRequest,
  DownloadStatus,
  EnqueueResult,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { TaskUpdate } from '~/schemas/download/task'
import type { DownloadManagerPorts } from './downloads/types'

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
    const downloadRecords = await loadDownloadRecords()

    await reconcileDownloads(
      downloadRecords,
      ports,
      () => {
        needsPersist = true
      },
      id,
    )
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
    const downloadRecords = records ?? []
    const removed = getExpiredDownloads(downloadRecords)

    if (!removed.length) {
      return false
    }

    records = differenceBy(downloadRecords, removed, record => record)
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
    const downloadRecords = await loadDownloadRecords()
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

    const { findMatches, indexRecord, usedIds } = createDownloadMatcher(
      downloadRecords,
      requests.length,
    )
    const added = new Set<DownloadRecord>()
    let outstandingCount = downloadRecords.filter(isOutstanding).length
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
      const matchingRecords = findMatches({
        request,
        key,
        directory,
        archiveKey,
        broadcastId,
        preferences,
        filename,
      })
      const matchingRecord = matchingRecords.find(isOutstanding)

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
        && (matchingRecords.some(
          record => record.state === DOWNLOAD_STATES.complete,
        )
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

      const id = allocateQueueId(downloadRecords, usedIds)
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

      if (requests.length > 1) {
        indexRecord(record, downloadRecords.length)
      }

      downloadRecords.push(record)
      added.add(record)
      outstandingCount++

      entries.push({ request, record })
    }

    try {
      await persist()
    } catch (error) {
      records = downloadRecords.filter(record => !added.has(record))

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

        const waiting = downloadRecords.find(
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

      records = retained

      try {
        await persist()
      } catch (error) {
        records = downloadRecords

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

      if (needsPersist) {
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
      const downloadRecords = await loadDownloadRecords()

      return {
        outstanding: downloadRecords.filter(isOutstanding).length,
        records: structuredClone(
          downloadRecords.filter(record => record.archiveRefs?.length),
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
    ...taskPages,
    retryFile,
    enqueueDownload,
    list,
    performAction,
    enqueueBatch,
    clearHistory,
    refresh,
  }
}
