import * as v from 'valibot'
import { DownloadStatusSchema } from '~/schemas/download/status'
import { ACTIVE_DOWNLOAD_STATES, HISTORY_MEDIA_TYPES } from '../constants'
import type { DownloadStatus, HistoryType } from '../types'

/**
 * Validates progress received from the extension background before rendering it.
 *
 * @param value - Untrusted download status from a runtime response.
 * @returns Whether the value has the required status fields and a supported state.
 */
export function isDownloadStatus(value: unknown): value is DownloadStatus {
  return v.is(DownloadStatusSchema, value)
}

/**
 * Identifies finished tasks eligible for removal from download history.
 *
 * @param download - Download status to check.
 * @returns Whether the task has reached a terminal state.
 */
export function isTerminalDownload(download: DownloadStatus): boolean {
  return !ACTIVE_DOWNLOAD_STATES.includes(download.state)
}

/**
 * Searches local download metadata and optionally matches an exact author.
 *
 * @param downloads - Download records to search.
 * @param filters - Search text, exact author, and media group.
 * @param filters.query - Case-insensitive search text for filenames, post IDs, and authors.
 * @param filters.author - Optional exact author filter with or without the @ prefix.
 * @param filters.type - Media group, combining MP4 and HLS as videos.
 * @returns Matching records in their original order.
 */
export function filterDownloadHistory(
  downloads: DownloadStatus[],
  {
    query = '',
    author = '',
    type = HISTORY_MEDIA_TYPES.all,
  }: {
    query?: string
    author?: string
    type?: HistoryType
  },
): DownloadStatus[] {
  const normalizedQuery = query.trim().toLowerCase()
  const normalizedAuthor = author.replace(/^@/, '').toLowerCase()

  return downloads.filter(download => {
    const category =
      download.format === HISTORY_MEDIA_TYPES.gif
      || download.format === HISTORY_MEDIA_TYPES.image
        ? download.format
        : HISTORY_MEDIA_TYPES.video

    if (type !== HISTORY_MEDIA_TYPES.all && category !== type) {
      return false
    }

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
 *
 * @param filename - Display name to split before truncation.
 * @returns The clippable stem and preserved suffix, empty if no extension matches.
 */
export function splitDownloadFilename(filename: string) {
  const suffix = /(?:[ _-]?\d{2,5}x\d{2,5})?\.[a-z\d]{1,8}$/i.exec(filename)

  return suffix ? [filename.slice(0, suffix.index), suffix[0]] : [filename, '']
}
