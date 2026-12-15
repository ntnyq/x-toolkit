import { isInteger, isNumber, isString, isUndefined } from '@ntnyq/utils'
import { MAX_MEDIA_PER_POST } from '~/constants/video'
import { isRecord } from '~/utils/isRecord'
import { isPostId } from '~/utils/video/identity'
import { DOWNLOAD_STATES } from './constants'
import type { DownloadState, DownloadStatus } from './types'

/**
 * Accepted state strings from the browser and the persisted queue.
 */
const DOWNLOAD_STATE_SET = new Set<string>(DOWNLOAD_STATES)

/**
 * Checks a state before using it in a record or progress update.
 */
export function isDownloadState(value: unknown): value is DownloadState {
  return isString(value) && DOWNLOAD_STATE_SET.has(value)
}

/**
 * Validates progress received from the extension background before rendering it.
 *
 * @param value - Untrusted download status from a runtime response.
 * @returns Whether the value has the required status fields and a supported state.
 */
export function isDownloadStatus(value: unknown): value is DownloadStatus {
  return (
    isRecord(value)
    && isNumber(value['id'])
    && Number.isSafeInteger(value['id'])
    && isPostId(value['postId'])
    && isString(value['filename'])
    && (isUndefined(value['mediaId']) || isPostId(value['mediaId']))
    && isNumber(value['mediaIndex'])
    && isInteger(value['mediaIndex'])
    && value['mediaIndex'] >= 1
    && value['mediaIndex'] <= MAX_MEDIA_PER_POST
    && isNumber(value['bytesReceived'])
    && Number.isFinite(value['bytesReceived'])
    && isNumber(value['totalBytes'])
    && Number.isFinite(value['totalBytes'])
    && isNumber(value['startedAt'])
    && Number.isFinite(value['startedAt'])
    && (isUndefined(value['author']) || isString(value['author']))
    && (isUndefined(value['error']) || isString(value['error']))
    && isDownloadState(value['state'])
  )
}

/**
 * Identifies finished tasks eligible for removal from download history.
 *
 * @param download - Download status to check.
 * @returns Whether the task has reached a terminal state.
 */
export function isTerminalDownload(download: DownloadStatus): boolean {
  return !['queued', 'in_progress', 'paused'].includes(download.state)
}

/**
 * Searches local download metadata and optionally matches an exact author.
 *
 * @param downloads - Download records to search.
 * @param query - Case-insensitive search text for filenames, post IDs, and authors.
 * @param author - Optional exact author filter with or without the @ prefix.
 * @returns Matching records in their original order.
 */
export function filterDownloadHistory(
  downloads: DownloadStatus[],
  query: string,
  author = '',
): DownloadStatus[] {
  const normalizedQuery = query.trim().toLowerCase()
  const normalizedAuthor = author.replace(/^@/, '').toLowerCase()

  return downloads.filter(download => {
    if (
      normalizedAuthor
      && download.author?.toLowerCase() !== normalizedAuthor
    ) {
      return false
    }

    return [download.filename, download.postId, download.author ?? '']
      .join(' ')
      .toLowerCase()
      .includes(normalizedQuery)
  })
}

/**
 * Keeps a trailing resolution and extension visible when the name is clipped.
 */
export function splitDownloadFilename(filename: string) {
  const suffix = /(?:[ _-]?\d{2,5}x\d{2,5})?\.[a-z\d]{1,8}$/i.exec(filename)

  return suffix ? [filename.slice(0, suffix.index), suffix[0]] : [filename, '']
}
