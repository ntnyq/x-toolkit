import { isUndefined } from '@ntnyq/utils'
import {
  ACTIVE_DOWNLOAD_STATES,
  MAX_TERMINAL_RECORDS,
} from '~/features/downloads/constants'
import type { DownloadRecord } from '~/features/downloads/types'

/**
 * Identifies transfers that must remain available for queue management.
 *
 * @param record - Tracked download or queue entry.
 * @returns Whether it is queued, transferring, or paused.
 */
export function isOutstanding(record: DownloadRecord) {
  return (
    record.state !== undefined && ACTIVE_DOWNLOAD_STATES.includes(record.state)
  )
}

/**
 * Split owned history without removing live tasks or unacknowledged archive receipts.
 * @param records - Insertion-ordered queue snapshot.
 * @param ids - Native or queue IDs to clear, omitted for all eligible records.
 * @returns Retained and removable records in their original order.
 */
export function partitionHistory(records: DownloadRecord[], ids?: number[]) {
  const selected = ids ? new Set(ids) : undefined
  const retained: DownloadRecord[] = []
  const removed: DownloadRecord[] = []

  for (const record of records) {
    if (
      isOutstanding(record)
      || record.archiveRefs?.length
      || (selected
        && !selected.has(record.id)
        && (isUndefined(record.queueId) || !selected.has(record.queueId)))
    ) {
      retained.push(record)
    } else {
      removed.push(record)
    }
  }

  return {
    retained,
    removed,
  }
}
/**
 * @param records - Queue in admission order.
 * @returns Oldest unreferenced terminal records exceeding the history limit.
 */
export function getExpiredDownloads(records: DownloadRecord[]) {
  const terminal = records.filter(
    record => !isOutstanding(record) && !record.archiveRefs?.length,
  )

  return terminal.slice(0, -MAX_TERMINAL_RECORDS)
}
