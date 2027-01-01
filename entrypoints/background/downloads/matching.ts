import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { FILE_JOB_MESSAGES } from '~/schemas/fileJob/messageTypes'
import { normalizeMediaId } from '~/utils/video/identity'
import type {
  DownloadRecord,
  DownloadRequest,
} from '~/features/downloads/types'
import type { DownloadPreferences } from '~/features/preferences/types'

/**
 * Identity and output constraints for one request in a batch.
 */
type MatchOptions = {
  /**
   * Requested media and source post.
   */
  request: DownloadRequest
  /**
   * Stable file task identity when available.
   */
  key?: string
  /**
   * Archive destination requiring an exact output match.
   */
  directory?: string
  /**
   * Identity of the archived file.
   */
  archiveKey?: string
  /**
   * Replay broadcast associated with the task.
   */
  broadcastId?: string
  /**
   * Output settings used for archive deduplication.
   */
  preferences: Pick<DownloadPreferences, 'filenameTemplate' | 'saveAs'>
  /**
   * Resolved output filename.
   */
  filename: string
}
/**
 * @param downloadRecords - Live array in admission order, including new reservations.
 * @param batchSize - Avoid constructing an index for single submissions.
 * @returns Ordered candidate matching, ID reservations and incremental indexing.
 */
export function createDownloadMatcher(
  downloadRecords: DownloadRecord[],
  batchSize: number,
) {
  // Index positions preserve admission order when media and post candidates overlap.
  const positionsByKey = new Map<string, number[]>()
  const usedIds = batchSize > 1 ? new Set<number>() : undefined

  function getMatchKeys(
    request: DownloadRecord['request'] | DownloadRequest,
    fileKey?: string,
  ) {
    if (fileKey || request.type === FILE_JOB_MESSAGES.fileTask) {
      return [`file:${fileKey}`]
    }

    const mediaId = normalizeMediaId(request.mediaId)
    const keys = [`post:${request.postId}`]

    if (mediaId) {
      keys.push(`media:${mediaId}`)
    } else if (request.type === DOWNLOAD_MESSAGES.downloadHls) {
      // Archive HLS requests also compare two absent media IDs.
      keys.push('hls:unknown')
    }

    return keys
  }

  function indexRecord(record: DownloadRecord, position: number) {
    usedIds?.add(record.id)

    if (record.queueId !== undefined) {
      usedIds?.add(record.queueId)
    }

    for (const key of getMatchKeys(record.request, record.fileKey)) {
      const positions = positionsByKey.get(key) ?? []

      positions.push(position)
      positionsByKey.set(key, positions)
    }
  }

  if (batchSize > 1) {
    downloadRecords.forEach(indexRecord)
  }

  function findMatches({
    request,
    key,
    directory,
    archiveKey,
    broadcastId,
    preferences,
    filename,
  }: MatchOptions) {
    const mediaId = normalizeMediaId(request.mediaId)
    const candidates =
      batchSize === 1
        ? downloadRecords
        : Array.from(
            new Set(
              getMatchKeys(request, key).flatMap(
                matchKey => positionsByKey.get(matchKey) ?? [],
              ),
            ),
          )
            .sort((a, b) => a - b)
            .map(position => downloadRecords[position]!)
    const matchesDownloadRequest = (record: DownloadRecord) => {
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

      const previousMediaId = normalizeMediaId(previous.mediaId)

      if (mediaId && previousMediaId) {
        // Active progress belongs to its own post. A completed file can
        // also be recognized when another author shares the same video.
        return (
          previousMediaId === mediaId
          && (previous.postId === request.postId
            || record.state === DOWNLOAD_STATES.complete)
        )
      }

      return (
        previous.postId === request.postId
        && previous.mediaIndex === request.mediaIndex
      )
    }

    return candidates.filter(matchesDownloadRequest)
  }

  return {
    findMatches,
    indexRecord,
    usedIds,
  }
}
