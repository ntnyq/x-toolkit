import { logger } from '~/utils/logger'
import { isOutstanding } from './history'
import type { DOWNLOAD_ACTIONS } from '~/features/downloads/constants'
import type {
  DownloadAction,
  DownloadRequest,
} from '~/features/downloads/types'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { DownloadActions } from './operations'

/**
 * Queue diagnostics without media payloads.
 */
const log = logger.withTag('downloads')

/**
 * Track archive submissions until durable acknowledgment.
 * @param operations - Operations owned by the serialized download manager.
 * @returns Handlers bound to this manager's records.
 */
export function createArchiveDownloads(operations: DownloadActions) {
  const {
    recordStore,
    runSerially,
    enqueue,
    controlRecord,
    startQueuedDownloads,
    pruneHistory,
  } = operations
  const { loadDownloadRecords, reconcile, persist } = recordStore

  /**
   * Control only transfers exclusively owned by the selected submissions.
   * @param submissions - Confirmed archive submission identifiers.
   * @param action - Requested queue state change.
   */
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
            recordStore.markDirty()
          }
        } catch (error) {
          log.warn('Could not control archive download', error)
        }
      }

      if (recordStore.needsPersist) {
        await persist()
      }

      await startQueuedDownloads()
    })
  }

  /**
   * @returns Outstanding count and detached receipts awaiting acknowledgment.
   */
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

  /**
   * Release history references after archive commit.
   * @param submissions - Identifiers committed to the archive database.
   */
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

  /**
   * Submit one archive group in media order.
   * @param task - Source tab and frozen output settings.
   * @param items - Media records corresponding to the requests.
   * @param requests - Validated transfer descriptors.
   * @returns Queue decisions in request order.
   */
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
    getArchiveSnapshot,
    acknowledgeArchiveSubmissions,
    enqueueArchive,
    controlArchive,
  }
}
