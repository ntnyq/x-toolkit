import type { DownloadRecord } from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'
import type { ArchiveMediaRecord, ArchiveTask } from '~/schemas/archive/model'
import type { createDownloadAdmission } from './admission'
import type { createDownloadControl } from './control'
import type { createQueueDispatcher } from './queue'
import type { createDownloadRecordStore } from './recordStore'

/**
 * Per-request preferences and reservation callback.
 */
export interface EnqueueOptions {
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

/**
 * Internal retry and archive metadata for a batch.
 */
export interface QueueAdmissionOptions extends EnqueueOptions {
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
 * Shared operations bound to one queue and its serialized mutation lock.
 */
export interface DownloadOperations {
  /**
   * Operations backed by the current snapshot.
   */
  recordStore: ReturnType<typeof createDownloadRecordStore>
  /**
   * Queue mutations and snapshot reads share the same order.
   */
  runSerially: <T>(operation: () => Promise<T>) => Promise<T>
  /**
   * Remove expired history before counting active jobs.
   */
  pruneHistory: () => boolean
  /**
   * Dispatch ready jobs within the configured transfer limit.
   */
  startQueuedDownloads: ReturnType<typeof createQueueDispatcher>
}
/**
 * Operations needed by retry and archive adapters after batch admission is bound.
 */
export interface DownloadActions extends DownloadOperations {
  /**
   * Admit requests inside an existing queue mutation.
   */
  enqueue: ReturnType<typeof createDownloadAdmission>['enqueue']
  /**
   * Apply a supported operation to an owned record.
   */
  controlRecord: ReturnType<typeof createDownloadControl>
}
