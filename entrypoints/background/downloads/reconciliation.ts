import { isUndefined } from '@ntnyq/utils'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { resolveSavedFileInfo } from '~/utils/download/savedFile'
import { isOutstanding } from './history'
import type { DownloadRecord, DownloadState } from '~/features/downloads/types'
import type { DownloadManagerPorts, NativeDownload } from './types'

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
 * Reconciles tracked native downloads without inspecting unrelated browser items.
 * Terminal snapshots remain history even after browser history is erased.
 *
 * @param downloadRecords - Live records in the serialized queue.
 * @param ports - Browser lookup adapter.
 * @param markDirty - Flag durable changes even when a later lookup fails.
 * @param id - Optional event ID; terminal records only need native reads when changed.
 * @returns Completion of native-state reconciliation.
 */

export async function reconcileDownloads(
  downloadRecords: DownloadRecord[],
  ports: Pick<DownloadManagerPorts, 'search'>,
  markDirty: () => void,
  id?: number,
) {
  for (const record of downloadRecords) {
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
        markDirty()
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
      || (state === DOWNLOAD_STATES.complete && record.savedPath !== savedPath)
    ) {
      markDirty()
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
