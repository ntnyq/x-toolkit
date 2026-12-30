import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { normalizeMediaId } from '~/utils/video/identity'
import type { DownloadRecord } from '~/features/downloads'
import type {
  DownloadLink,
  LinkedTask,
  Visit,
} from '~/schemas/browsing-history/model'

/**
 * The native ID may change as a direct download starts. Its queue identity stays fixed.
 */
export function createDownloadLink(
  record: DownloadRecord,
  viewerId: string,
): DownloadLink | undefined {
  if (
    !record.queueId
    || !record.startedAt
    || record.archiveOwned
    || record.directory
    || record.broadcastId
  ) {
    return
  }

  const { postId, mediaIndex, mediaId, kind } = record.request

  return {
    viewerId,
    postId,
    index: mediaIndex,
    kind: kind ?? MEDIA_KINDS.video,
    mediaId: normalizeMediaId(mediaId),
    queueId: record.queueId,
    startedAt: record.startedAt,
  }
}

/**
 * Rechecks every identity field before exposing live queue state to the history UI.
 */
export function resolveLinkedTask(
  link: DownloadLink,
  record?: DownloadRecord,
): LinkedTask | undefined {
  if (!record) {
    return
  }

  const current = createDownloadLink(record, link.viewerId)

  if (
    !current
    || current.postId !== link.postId
    || current.queueId !== link.queueId
    || current.startedAt !== link.startedAt
    || current.kind !== link.kind
    || current.index !== link.index
    || current.mediaId !== link.mediaId
  ) {
    return
  }

  const format =
    record.filename.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase() ?? ''
  const percent =
    record.totalBytes && record.totalBytes > 0
      ? Math.min(
          100,
          Math.floor((100 * (record.bytesReceived ?? 0)) / record.totalBytes),
        )
      : undefined

  return {
    ...link,
    id: record.id,
    state: record.state ?? DOWNLOAD_STATES.missing,
    format,
    percent,
  }
}

/**
 * Identifies the posts included by the downloaded filter, ignoring cover images.
 *
 * @param tasks - Verified queue entries for one viewer.
 * @returns Distinct post IDs regardless of retries or file format.
 */
export function getDownloadedPostIds(tasks: LinkedTask[]) {
  return new Set(
    tasks
      .filter(
        task =>
          task.state === DOWNLOAD_STATES.complete
          && task.kind !== MEDIA_KINDS.poster,
      )
      .map(task => task.postId),
  )
}

/**
 * Counts completed media positions once across formats and retries. Posters remain separate.
 *
 * @param visit - Daily post with its latest captured media order.
 * @param tasks - Verified queue entries for the current viewer.
 * @returns Related tasks and one-based positions verified by media kind and ID.
 */
export function summarizeDownloads(
  visit: Pick<Visit, 'postId' | 'media'>,
  tasks: LinkedTask[],
) {
  const related = tasks.filter(task => task.postId === visit.postId)
  const completed = new Set<number>()
  let isReliable = !!visit.media.length

  for (const task of related) {
    if (
      task.kind === MEDIA_KINDS.poster
      || task.state !== DOWNLOAD_STATES.complete
    ) {
      continue
    }

    // Only a stable ID can follow a media item when X changes the order.
    const index = visit.media.findIndex(
      media =>
        !!task.mediaId && media.id === task.mediaId && media.kind === task.kind,
    )

    if (index === -1) {
      isReliable = false
      continue
    }

    completed.add(index + 1)
  }

  return {
    related,
    completed,
    reliable: isReliable,
    finished: isReliable && completed.size === visit.media.length,
  }
}
