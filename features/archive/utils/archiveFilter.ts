import { memoize } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { DirectorySchema } from '~/schemas/archive/model'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import { DownloadRequestSchema } from '~/schemas/download/request'
import { sha256Hex } from '~/utils/sha256Hex'
import { normalizeMediaId } from '~/utils/video/identity'
import { selectPreferredVariant } from '~/utils/video/variants'
import type { DownloadRequest } from '~/features/downloads'
import type {
  ArchiveMediaRecord,
  ArchivePost,
  ArchiveTask,
  StoredArchivePost,
} from '~/schemas/archive/model'

/**
 * Builds a validated relative directory ending in a slash.
 *
 * @param task - Account and folder layout chosen for this archive.
 * @param post - Supplies the post ID or month, with undated posts grouped separately.
 * @param format - Folder name when grouping by media format.
 */
export function buildArchiveDirectory(
  task: Pick<ArchiveTask, 'profile' | 'options'>,
  post: Pick<ArchivePost, 'id' | 'createdAt'>,
  format: ArchiveMediaRecord['format'],
) {
  const name = task.profile.author.replace(
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i,
    '_$&',
  )
  const part = {
    month: post.createdAt?.slice(0, 7).replace('-', '/') ?? 'undated',
    post: post.id,
    format,
    author: '',
  }[task.options.layout]

  return v.parse(DirectorySchema, `X-Toolkit/${name}/${part ? `${part}/` : ''}`)
}

/**
 * Caches up to 32 calendar-date formatters by time zone.
 *
 * @param timeZone - Time zone used to resolve the calendar day.
 */
const getLocalDateFormatter = memoize(
  (timeZone: string) =>
    new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }),
  { resolver: timeZone => timeZone, maxSize: 32 },
)

/**
 * Formats an instant as a lexically sortable calendar date.
 *
 * @param ms - Milliseconds since the Unix epoch.
 * @param timeZone - Time zone used to resolve the calendar day.
 * @returns The local date in YYYY-MM-DD form.
 */
function formatLocalDate(ms: number, timeZone: string) {
  return getLocalDateFormatter(timeZone).format(ms)
}

/**
 * Finds the first instant on or after a civil date across clock changes.
 *
 * @param day - Calendar date in YYYY-MM-DD form.
 * @param zone - Time zone in which the date was selected.
 * @returns Milliseconds since the Unix epoch.
 */
function getStartOfDay(day: string, zone: string) {
  // Search one day either side of UTC midnight to cover local time offsets.
  let low = Date.parse(day) - 86400000
  let high = low + 172800000

  while (low < high) {
    const mid = Math.floor((low + high) / 2)

    if (formatLocalDate(mid, zone) < day) {
      low = mid + 1
    } else {
      high = mid
    }
  }

  return low
}

/**
 * Caches up to 128 resolved ranges across batches and persisted task snapshots.
 *
 * @param start - First included local calendar day.
 * @param end - Last included local calendar day.
 * @param zone - Time zone in which both dates were selected.
 * @returns Inclusive lower bound and exclusive upper bound in epoch milliseconds.
 */
const getDateRangeBounds = memoize(
  (start: string, end: string, zone: string) => {
    // Advance the calendar date before resolving midnight since local days can vary in length.
    const next = new Date(Date.parse(end) + 86400000).toISOString().slice(0, 10)

    return {
      after: getStartOfDay(start, zone),
      before: getStartOfDay(next, zone),
    }
  },
  {
    resolver: (start, end, zone) => JSON.stringify([start, end, zone]),
    maxSize: 128,
  },
)

/**
 * Converts inclusive calendar dates to a half-open interval in epoch milliseconds.
 *
 * @param scope - Collection scope with optional calendar date limits.
 * @returns An inclusive lower bound and exclusive upper bound, defaulting to zero and MAX_SAFE_INTEGER.
 */
export function getDateBounds(scope: ArchiveTask['options']['scope']) {
  if (scope.mode !== 'dateRange') {
    return {
      after: 0,
      before: Number.MAX_SAFE_INTEGER,
    }
  }

  // Give callers their own result so writes cannot affect subsequent batches.
  return {
    ...getDateRangeBounds(scope.start, scope.end, scope.zone),
  }
}

/**
 * Orders posts newest first in an ascending index, breaking ties by descending ID.
 *
 * @param post - Post whose timestamp and ID determine its index position.
 */
function getPostSortKey(post: ArchivePost) {
  const date = post.createdAt ? Date.parse(post.createdAt) : 0

  // Subtract from the maximum Date timestamp and invert ID digits to reverse both sort fields.
  return `${String(8640000000000000 - date).padStart(17, '0')}:${post.id
    .padStart(25, '0')
    .replace(/\d/g, n => String(9 - Number(n)))}`
}

/**
 * Applies task filters and separates stored metadata from session-only sources.
 *
 * @param task - Account, output settings and filters captured at creation.
 * @param input - Source post before filtering.
 * @param bounds - Inclusive start and exclusive end in epoch milliseconds.
 * @returns A post record even when excluded, plus matching output records and sources.
 */
export async function projectPost(
  task: ArchiveTask,
  input: ArchivePost,
  bounds: ReturnType<typeof getDateBounds>,
) {
  const { media, ...fields } = input
  const { options } = task
  const date = fields.createdAt ? Date.parse(fields.createdAt) : undefined
  const isIncremental = options.scope.mode === 'incremental'
  // Search moves the upper bound between pages. Keep the original cutoff for projection.
  const { after, before, upper } = task.checkpoint
  const isInRange = isIncremental
    ? date === undefined
      ? after === 0
      : date >= after && date < (upper ?? before)
    : options.scope.mode !== 'dateRange'
      || (date !== undefined && date >= bounds.after && date < bounds.before)
  const isEligible = options.kinds.includes(fields.kind) && isInRange
  const post: StoredArchivePost = {
    ...fields,
    schemaVersion: 1,
    taskId: task.id,
    sort: getPostSortKey(input),
    eligible: isEligible,
  }

  if (!options.text || !isEligible) {
    delete post.text
    post.completeness = 'none'
  }

  const outputs: {
    item: ArchiveMediaRecord
    request?: DownloadRequest
    preview?: string
  }[] = []

  async function add({
    index,
    format,
    id,
    request,
    actual,
  }: {
    index: number
    format: ArchiveMediaRecord['format']
    id: string
    request?: unknown
    actual?: string
  }) {
    if (!isEligible || !options.formats.includes(format)) {
      return
    }

    const parsed = v.safeParse(DownloadRequestSchema, request)
    // Keep the existing key for single-file imports. When several files
    // match, only reuse the selected rendition across archive tasks.
    const localSpec =
      task.source === 'local'
      && parsed.success
      && parsed.output.type === DOWNLOAD_MESSAGES.downloadVideo
      && (media[index - 1]?.variants.length ?? 0) > 1
        ? `local:${new URL(parsed.output.url).pathname}`
        : 'local'
    const spec =
      format === MEDIA_KINDS.photo || format === MEDIA_KINDS.poster
        ? 'orig'
        : task.source === 'local'
          ? localSpec
          : format === MEDIA_KINDS.animatedGif
            ? [task.settings.gifDownloadFormat, task.settings.quality].join(':')
            : task.settings.quality
    // Include the output settings so a new quality can be saved for the same source.
    const key = `${task.profile.userId}:${await sha256Hex([format, id, spec].join(':'))}`
    const item: ArchiveMediaRecord = {
      schemaVersion: 1,
      taskId: task.id,
      postId: post.id,
      sourcePostId: post.originalId,
      index,
      format,
      sort: `${post.sort}:${String(index).padStart(2, '0')}:${format}`,
      directory: buildArchiveDirectory(task, post, format),
      key,
      status:
        parsed.success || task.source === 'local' ? 'waiting' : 'unavailable',
      attempts: 0,
      actual,
      broadcastId: format === MEDIA_KINDS.replay ? post.broadcastId : undefined,
    }

    outputs.push({
      item,
      request: parsed.success ? parsed.output : undefined,
      preview:
        format === MEDIA_KINDS.replay ? undefined : media[index - 1]?.imageUrl,
    })
  }

  const base = {
    postId: post.originalId ?? post.id,
    author: post.author,
    createdAt: post.createdAt,
    sourcePostId: post.originalId,
    sourceAuthor: post.originalAuthor,
  }

  for (const [i, entry] of media.entries()) {
    const index = i + 1
    const common = {
      ...base,
      mediaIndex: index,
      sourcePostId: entry.sourcePostId ?? base.sourcePostId,
      sourceAuthor: entry.sourceAuthor ?? base.sourceAuthor,
    }
    const id = normalizeMediaId(entry.id) ?? `${base.postId}/${index}`
    const isAvailable = entry.unavailableReason === undefined

    if (entry.kind !== MEDIA_KINDS.photo) {
      const variant = selectPreferredVariant(
        entry.variants,
        task.settings.quality,
      )
      const kind = entry.kind ?? MEDIA_KINDS.video
      const request = variant
        ? {
            ...common,
            type: DOWNLOAD_MESSAGES.downloadVideo,
            kind,
            url: variant.url,
            mediaId: normalizeMediaId(entry.id),
          }
        : entry.hasHls && kind === MEDIA_KINDS.video
          ? {
              ...common,
              type: DOWNLOAD_MESSAGES.downloadHls,
              kind,
              mediaId: entry.id,
              quality: task.settings.quality,
            }
          : undefined

      await add({
        index,
        format: kind,
        id,
        request: isAvailable ? request : undefined,
        actual: variant?.height
          ? `${variant.width}x${variant.height}`
          : undefined,
      })
    }

    if (entry.kind === MEDIA_KINDS.photo || entry.imageUrl) {
      const kind =
        entry.kind === MEDIA_KINDS.photo
          ? MEDIA_KINDS.photo
          : MEDIA_KINDS.poster

      await add({
        index,
        format: kind,
        id: entry.imageUrl ?? id,
        request: isAvailable
          ? {
              ...common,
              type: DOWNLOAD_MESSAGES.downloadImage,
              kind,
              url: entry.imageUrl,
            }
          : undefined,
      })
    }
  }

  if (post.broadcastId && task.source === 'page') {
    await add({
      index: 1,
      format: MEDIA_KINDS.replay,
      id: post.broadcastId,
      request: {
        ...base,
        mediaIndex: 1,
        type: DOWNLOAD_MESSAGES.downloadHls,
        kind: MEDIA_KINDS.video,
        mediaId: `broadcast-${post.broadcastId}`,
        quality: task.settings.quality,
      },
    })
  }

  return {
    post,
    outputs,
  }
}
