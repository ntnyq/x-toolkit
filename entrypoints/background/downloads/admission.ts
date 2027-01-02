import { MEDIA_KINDS } from '~/constants/media'
import {
  DOWNLOAD_STATES,
  MAX_OUTSTANDING_DOWNLOADS,
} from '~/features/downloads/constants'
import { buildFilename } from '~/features/preferences/utils/filename'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { logger } from '~/utils/logger'
import { getFileKey } from '../fileHistory'
import { isOutstanding } from './history'
import { createDownloadMatcher } from './matching'
import { prepareDownloadBatch } from './preparation'
import type {
  DownloadRecord,
  DownloadRequest,
  EnqueueResult,
  ImageDownloadRequest,
} from '~/features/downloads/types'
import type {
  DownloadOperations,
  EnqueueOptions,
  QueueAdmissionOptions,
} from './operations'
import type { DownloadManagerPorts } from './types'

/**
 * Queue diagnostics without media payloads.
 */
const log = logger.withTag('downloads')

/**
 * Validate, reserve and persist a batch before starting any transfers.
 * @param operations - Operations owned by the serialized download manager.
 * @returns Handlers bound to this manager's records.
 */
export function createDownloadAdmission(
  operations: DownloadOperations & {
    /**
     * Native API and file task adapters.
     */
    ports: DownloadManagerPorts
    /**
     * Allocate a unique queue identifier within a batch.
     */
    allocateQueueId: (
      records: DownloadRecord[],
      usedIds?: Set<number>,
    ) => number
  },
) {
  const {
    recordStore,
    runSerially,
    pruneHistory,
    startQueuedDownloads,
    ports,
    allocateQueueId,
  } = operations
  const { reconcile, loadDownloadRecords, persist } = recordStore
  const files = ports.files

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
    const { preferences, normalizeRequest, prepareFileTasks } =
      await prepareDownloadBatch(ports, requests, options)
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

    /**
     * Reuse outstanding work even when a completed download was explicitly confirmed.
     * @param request - Normalized media identity.
     * @param matchingRecords - Existing records ordered by the matcher.
     * @param submission - Optional durable archive reference.
     * @param directory - Archive folder excluded from legacy checks.
     * @param key - Optional file history identity.
     * @returns A reusable record or a confirmation error for completed media.
     */
    async function resolveDuplicate(
      request: DownloadRequest,
      matchingRecords: DownloadRecord[],
      submission?: string,
      directory?: string,
      key?: string,
    ) {
      const matchingRecord = matchingRecords.find(isOutstanding)

      if (matchingRecord) {
        if (submission) {
          matchingRecord.archiveRefs = [
            ...(matchingRecord.archiveRefs ?? []),
            submission,
          ]
        } else if (matchingRecord.archiveOwned) {
          matchingRecord.archiveOwned = false
        }

        return {
          record: matchingRecord,
        }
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
        return {
          error: 'duplicateDownload',
        }
      }
    }

    for (const [index, submitted] of requests.entries()) {
      const { request, titleFilename } = normalizeRequest(submitted)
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
      const existing = await resolveDuplicate(
        request,
        matchingRecords,
        item?.submission,
        directory,
        key,
      )

      if (existing) {
        entries.push({ request, ...existing })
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
      recordStore.records = downloadRecords.filter(record => !added.has(record))

      throw error
    }

    // History storage failures must not strand admitted queue entries.
    await options
      .onReserved?.([...added])
      .catch(error => log.warn('Could not link visits', error))

    if (await prepareFileTasks(downloadRecords, added, images, gifs)) {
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

  return {
    enqueue,
    enqueueBatch,
    enqueueDownload,
  }
}
