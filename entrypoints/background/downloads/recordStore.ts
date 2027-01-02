import { isArray, isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { StoredDownloadRecordSchema } from '~/schemas/download/record'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { isOutstanding } from './history'
import { reconcileDownloads } from './reconciliation'
import type { DownloadRecord } from '~/features/downloads/types'
import type { DownloadManagerPorts } from './types'

/**
 * Own recovery and persistence for one serialized download manager.
 * @param ports - Browser storage and task ownership adapters.
 * @returns Access to the current snapshot and its reconciliation operations.
 */
export function createDownloadRecordStore(ports: DownloadManagerPorts) {
  const files = ports.files
  let records: DownloadRecord[] | undefined
  let needsPersist = false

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

  return {
    loadDownloadRecords,
    persist,
    reconcile,
    ownsTaskTab,
    detachTaskTab,
    get records() {
      return records
    },
    set records(next) {
      records = next
    },
    get needsPersist() {
      return needsPersist
    },
    markDirty() {
      needsPersist = true
    },
  }
}
