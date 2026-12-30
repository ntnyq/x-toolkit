import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { MediaItemSchema } from '~/schemas/media/item'
import {
  FilenameTemplateSchema,
  GifDownloadFormatSchema,
  QualityPreferenceSchema,
} from '~/schemas/preference/download'
import {
  AuthorSchema,
  BroadcastIdSchema,
  PostIdSchema,
} from '~/schemas/shared/identity'
import { MediaIndexSchema } from '~/schemas/shared/media'
import { SafeIntegerSchema } from '~/schemas/shared/number'

/**
 * Decimal account ID kept as text to preserve all digits.
 */
export const UserIdSchema = PostIdSchema

/**
 * The stable account ID identifies the archive owner across screen name changes.
 */
export const ArchiveProfileSchema = v.object({
  userId: UserIdSchema,
  author: AuthorSchema,
})

/**
 * Non-negative safe integer for counts, byte sizes and epoch milliseconds.
 */
export const NonNegativeIntegerSchema = v.pipe(SafeIntegerSchema, v.minValue(0))

/**
 * UUID identifying a task, a scan run or an individual download submission.
 */
export const UuidSchema = v.pipe(v.string(), v.uuid())

/**
 * Post categories available when filtering an account's posts.
 */
export const ARCHIVE_POST_KINDS = [
  'original',
  'reply',
  'repost',
  'quote',
] as const

/**
 * Archive outputs selectable independently, including posters and replays.
 */
export const ARCHIVE_MEDIA_FORMATS = [
  MEDIA_KINDS.photo,
  MEDIA_KINDS.video,
  MEDIA_KINDS.animatedGif,
  MEDIA_KINDS.poster,
  MEDIA_KINDS.replay,
] as const

/**
 * Profile captures, API timelines and searches, and local archive imports.
 */
export const ARCHIVE_SOURCES = ['page', 'timeline', 'search', 'local'] as const

/**
 * Folder layouts available under the account's archive directory.
 */
export const ARCHIVE_DIRECTORY_LAYOUTS = [
  'month',
  'author',
  'format',
  'post',
] as const

/**
 * Media states counted separately for each archive task.
 */
export const ARCHIVE_MEDIA_STATES = [
  'waiting',
  'queued',
  'saved',
  'skipped',
  'excluded',
  'unavailable',
  'failed',
  'review',
  'duplicate',
] as const

/**
 * Collection method used to resume a scan from its checkpoint.
 */
export const ArchiveSourceSchema = v.picklist(ARCHIVE_SOURCES)

/**
 * Collection method stored on an archive task.
 */
export type ArchiveSource = v.InferOutput<typeof ArchiveSourceSchema>

/**
 * Output category distinguishing a video from its poster, for example.
 */
export const ArchiveMediaFormatSchema = v.picklist(ARCHIVE_MEDIA_FORMATS)

/**
 * Current state of one archive output, independent of the task's scan state.
 */
export const ArchiveMediaStatusSchema = v.picklist(ARCHIVE_MEDIA_STATES)

/**
 * Calendar date in YYYY-MM-DD form. Round-tripping through UTC rejects
 * impossible dates that JavaScript rolls into the next month.
 */
export const DaySchema = v.pipe(
  v.string(),
  v.isoDate(),
  v.check(
    day =>
      Number.isFinite(Date.parse(day))
      && new Date(day).toISOString().startsWith(day),
  ),
)

/**
 * Time zone recognized by Intl for interpreting the selected calendar dates.
 */
export const TimeZoneSchema = v.pipe(
  v.string(),
  v.maxLength(80),
  v.check(timeZone => {
    try {
      return !!new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions()
        .timeZone
    } catch {
      return false
    }
  }),
)

/**
 * A scan can collect all posts, the latest matches, an inclusive date range
 * in a chosen time zone or changes since a previous task.
 */
const ArchiveScopeSchema = v.variant('mode', [
  v.strictObject({ mode: v.literal('all') }),
  v.strictObject({
    mode: v.literal('latest'),
    limit: v.pipe(NonNegativeIntegerSchema, v.minValue(1)),
  }),
  v.strictObject({
    mode: v.literal('dateRange'),
    start: DaySchema,
    end: DaySchema,
    zone: TimeZoneSchema,
  }),
  v.strictObject({
    mode: v.literal('incremental'),
    previousTaskId: UuidSchema,
  }),
])

/**
 * Deduplicate post kinds and formats while preserving selection order.
 * Text alone is valid. Date ranges must be ordered, and the latest-post limit
 * requires the scan to finish before downloads start.
 */
export const ArchiveOptionsSchema = v.pipe(
  v.strictObject({
    scope: ArchiveScopeSchema,
    kinds: v.pipe(
      v.array(v.picklist(ARCHIVE_POST_KINDS)),
      v.nonEmpty(),
      v.maxLength(ARCHIVE_POST_KINDS.length),
      v.transform(values => [...new Set(values)]),
    ),
    formats: v.pipe(
      v.array(ArchiveMediaFormatSchema),
      v.maxLength(ARCHIVE_MEDIA_FORMATS.length),
      v.transform(values => [...new Set(values)]),
    ),
    layout: v.picklist(ARCHIVE_DIRECTORY_LAYOUTS),
    /**
     * Start downloading matching media while the scan is still running.
     */
    stream: v.boolean(),
    /**
     * Retain the text of posts that match the filters.
     */
    text: v.boolean(),
    /**
     * Reuse saved files with the same archive key unless forced to download.
     */
    skip: v.boolean(),
  }),
  v.check(
    o =>
      !!(o.text || o.formats.length)
      && (!o.stream || o.scope.mode !== 'latest')
      && (o.scope.mode !== 'dateRange' || o.scope.start <= o.scope.end),
  ),
)

/**
 * Download preferences captured at task creation and reused when resuming.
 */
export const ArchiveSettingsSchema = v.object({
  quality: QualityPreferenceSchema,
  filenameTemplate: FilenameTemplateSchema,
  gifDownloadFormat: GifDownloadFormatSchema,
  saveAs: v.boolean(),
})

/**
 * Metadata shared by incoming and stored posts. Timestamps are normalized
 * to UTC and text completeness distinguishes summaries from full posts.
 */
const ARCHIVE_POST_FIELDS = {
  ...ArchiveProfileSchema.entries,
  id: PostIdSchema,
  kind: v.picklist(ARCHIVE_POST_KINDS),
  createdAt: v.optional(
    v.pipe(
      v.string(),
      v.maxLength(50),
      v.toDate(),
      v.transform(date => date.toISOString()),
    ),
  ),
  originalId: v.optional(PostIdSchema),
  originalAuthor: v.optional(AuthorSchema),
  replyId: v.optional(PostIdSchema),
  quoteId: v.optional(PostIdSchema),
  broadcastId: v.optional(BroadcastIdSchema),
  text: v.optional(v.pipe(v.string(), v.maxLength(100000))),
  completeness: v.picklist(['none', 'summary', 'full']),
}

/**
 * Incoming post with up to 16 media items, including posts with text alone.
 */
export const ArchivePostSchema = v.object({
  ...ARCHIVE_POST_FIELDS,
  media: v.pipe(v.array(MediaItemSchema), v.maxLength(16)),
})

/**
 * Indexed post metadata with a task-specific sort key and filter result.
 * Media outputs are stored separately.
 */
export const StoredArchivePostSchema = v.object({
  ...ARCHIVE_POST_FIELDS,
  schemaVersion: v.literal(1),
  taskId: UuidSchema,
  sort: v.string(),
  eligible: v.boolean(),
})

/**
 * Scan progress needed to resume a page capture, API scan or local import.
 */
export const ArchiveCheckpointSchema = v.object({
  /**
   * Distinct posts processed, including those excluded by the filters.
   */
  position: NonNegativeIntegerSchema,
  /**
   * Posts currently eligible for the archive after filtering.
   * @default 0
   */
  selected: v.optional(NonNegativeIntegerSchema, 0),
  earliest: v.optional(v.string()),
  latest: v.optional(v.string()),
  undated: NonNegativeIntegerSchema,
  cursor: v.optional(v.pipe(v.string(), v.maxLength(4096))),
  /**
   * Cursor hashes used to detect repeated pages within the current window.
   */
  seen: v.array(v.string()),
  /**
   * API requests charged to the budget, including the request in flight.
   */
  used: NonNegativeIntegerSchema,
  budget: NonNegativeIntegerSchema,
  /**
   * Exclusive end of the current search window in epoch milliseconds.
   */
  before: NonNegativeIntegerSchema,
  /**
   * Original cutoff in epoch milliseconds, retained as the search moves back.
   */
  upper: v.optional(NonNegativeIntegerSchema),
  /**
   * Inclusive lower bound for the scan in epoch milliseconds.
   */
  after: NonNegativeIntegerSchema,
  /**
   * Number of API time windows whose pages have been exhausted.
   */
  windows: NonNegativeIntegerSchema,
  /**
   * Earliest time to resume after rate limiting, in epoch milliseconds.
   */
  retryAt: v.optional(NonNegativeIntegerSchema),
  /**
   * Local archive digest checked when the user reselects the source files.
   */
  fingerprint: v.optional(v.string()),
})

/**
 * Persistent task with independent scan and download states, a checkpoint
 * and per-status media counts.
 */
export const ArchiveTaskSchema = v.object({
  schemaVersion: v.literal(1),
  id: UuidSchema,
  profile: ArchiveProfileSchema,
  source: ArchiveSourceSchema,
  options: ArchiveOptionsSchema,
  settings: ArchiveSettingsSchema,
  scan: v.picklist(['scanning', 'paused', 'completed', 'cancelled']),
  download: v.picklist([
    'pending',
    'downloading',
    'paused',
    'completed',
    'cancelled',
  ]),
  /**
   * Changes when the scan stops or resumes so stale messages can be rejected.
   */
  run: UuidSchema,
  /**
   * Sort key of the single media item selected for retry.
   */
  retrySort: v.optional(v.string()),
  tabId: v.optional(NonNegativeIntegerSchema),
  reason: v.picklist([
    'user',
    'end',
    'closed',
    'budget',
    'rate',
    'auth',
    'cursor',
    'storage',
    'network',
    'limit',
    'cancelled',
    'invalid',
    'running',
  ]),
  /**
   * Task creation time in epoch milliseconds.
   */
  created: NonNegativeIntegerSchema,
  /**
   * Last task update in epoch milliseconds.
   */
  updated: NonNegativeIntegerSchema,
  checkpoint: ArchiveCheckpointSchema,
  counts: v.object({
    waiting: NonNegativeIntegerSchema,
    queued: NonNegativeIntegerSchema,
    saved: NonNegativeIntegerSchema,
    excluded: NonNegativeIntegerSchema,
    skipped: NonNegativeIntegerSchema,
    unavailable: NonNegativeIntegerSchema,
    failed: NonNegativeIntegerSchema,
    review: NonNegativeIntegerSchema,
    duplicate: NonNegativeIntegerSchema,
  }),
  /**
   * Total bytes saved by this task, excluding reused files.
   */
  bytes: NonNegativeIntegerSchema,
})

/**
 * Archive directory relative to the downloads folder, including the trailing
 * slash and any subdirectory selected by the layout.
 */
export const DirectorySchema = v.pipe(
  v.string(),
  v.regex(
    /^X-Toolkit\/\w{1,31}\/(?:(?:\d{4}\/(?:0[1-9]|1[0-2])|undated|photo|video|animated_gif|poster|replay|\d{1,25})\/)?$/,
  ),
)

/**
 * A supported media filename under a validated archive directory. Reject
 * nested filenames, control characters and consecutive dots.
 */
export const RelativePathSchema = v.pipe(
  v.string(),
  v.maxLength(360),
  v.check(path => {
    const i = path.lastIndexOf('/') + 1

    return (
      v.is(DirectorySchema, path.slice(0, i))
      && /^[^./\\:\p{Cc}][^/\\:\p{Cc}]*\.(?:jpe?g|png|webp|gif|mp4)$/iu.test(
        path.slice(i),
      )
      && !path.includes('..')
    )
  }),
)

/**
 * Saved file indexed by account ID and a digest of the output format,
 * source identity and requested rendition or conversion settings.
 */
export const ArchiveFileRecordSchema = v.object({
  schemaVersion: v.literal(1),
  key: v.pipe(v.string(), v.regex(/^\d{1,25}:[a-f0-9]{64}$/)),
  path: RelativePathSchema,
  bytes: NonNegativeIntegerSchema,
  /**
   * Time the save was recorded, in epoch milliseconds.
   */
  savedAt: NonNegativeIntegerSchema,
  nativeId: v.optional(NonNegativeIntegerSchema),
  /**
   * Image size label or video dimensions recorded for the saved file.
   */
  actual: v.optional(v.pipe(v.string(), v.maxLength(60))),
})

/**
 * One output for a post and media position. A submission links it to a
 * queue attempt, while the file key can be reused across tasks.
 */
export const ArchiveMediaRecordSchema = v.object({
  schemaVersion: v.literal(1),
  taskId: UuidSchema,
  postId: PostIdSchema,
  sourcePostId: v.optional(PostIdSchema),
  index: MediaIndexSchema,
  format: ArchiveMediaFormatSchema,
  sort: v.string(),
  key: ArchiveFileRecordSchema.entries.key,
  status: ArchiveMediaStatusSchema,
  attempts: NonNegativeIntegerSchema,
  /**
   * Earliest automatic retry time in epoch milliseconds.
   */
  retryAt: v.optional(NonNegativeIntegerSchema),
  directory: DirectorySchema,
  submission: v.optional(UuidSchema),
  queueId: v.optional(SafeIntegerSchema),
  file: v.optional(ArchiveFileRecordSchema),
  error: v.optional(v.pipe(v.string(), v.maxLength(128))),
  force: v.optional(v.boolean()),
  actual: v.optional(v.string()),
  broadcastId: v.optional(BroadcastIdSchema),
})

/**
 * Account identity shared by the source and its archive tasks.
 */
export type ArchiveProfile = v.InferOutput<typeof ArchiveProfileSchema>

/**
 * Source post before task filters and output selection are applied.
 */
export type ArchivePost = v.InferOutput<typeof ArchivePostSchema>

/**
 * Post metadata retained for archive queries and exports.
 */
export type StoredArchivePost = v.InferOutput<typeof StoredArchivePostSchema>

/**
 * Validated collection scope, filters and output preferences.
 */
export type ArchiveOptions = v.InferOutput<typeof ArchiveOptionsSchema>

/**
 * Resumable archive task with its settings and progress snapshot.
 */
export type ArchiveTask = v.InferOutput<typeof ArchiveTaskSchema>

/**
 * Archive item tracked from selection through download and retries.
 */
export type ArchiveMediaRecord = v.InferOutput<typeof ArchiveMediaRecordSchema>

/**
 * Saved output used to recognize files already archived for this account.
 */
export type ArchiveFileRecord = v.InferOutput<typeof ArchiveFileRecordSchema>
