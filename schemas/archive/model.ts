import * as v from 'valibot'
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
export const Count = v.pipe(SafeIntegerSchema, v.minValue(0))

/**
 * UUID identifying a task, a scan run or an individual download submission.
 */
export const Token = v.pipe(v.string(), v.uuid())

/**
 * Post categories available when filtering an account's posts.
 */
export const kinds = ['original', 'reply', 'repost', 'quote'] as const

/**
 * Archive outputs selectable independently, including posters and replays.
 */
export const formats = [
  'photo',
  'video',
  'animated_gif',
  'poster',
  'replay',
] as const

/**
 * Profile captures, API timelines and searches, and local archive imports.
 */
export const sources = ['page', 'timeline', 'search', 'local'] as const

/**
 * Folder layouts available under the account's archive directory.
 */
export const layouts = ['month', 'author', 'format', 'post'] as const

/**
 * Media states counted separately for each archive task.
 */
export const states = [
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
export const Source = v.picklist(sources)

/**
 * Output category distinguishing a video from its poster, for example.
 */
export const Format = v.picklist(formats)

/**
 * Current state of one archive output, independent of the task's scan state.
 */
export const Status = v.picklist(states)

/**
 * Calendar date in YYYY-MM-DD form. Round-tripping through UTC rejects
 * impossible dates that JavaScript rolls into the next month.
 */
export const Day = v.pipe(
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
export const Zone = v.pipe(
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
const Scope = v.variant('mode', [
  v.strictObject({ mode: v.literal('all') }),
  v.strictObject({
    mode: v.literal('latest'),
    limit: v.pipe(Count, v.minValue(1)),
  }),
  v.strictObject({
    mode: v.literal('dateRange'),
    start: Day,
    end: Day,
    zone: Zone,
  }),
  v.strictObject({ mode: v.literal('incremental'), previousTaskId: Token }),
])

/**
 * Deduplicate post kinds and formats while preserving selection order.
 * Text alone is valid. Date ranges must be ordered, and the latest-post limit
 * requires the scan to finish before downloads start.
 */
export const ArchiveOptionsSchema = v.pipe(
  v.strictObject({
    scope: Scope,
    kinds: v.pipe(
      v.array(v.picklist(kinds)),
      v.nonEmpty(),
      v.maxLength(kinds.length),
      v.transform(values => [...new Set(values)]),
    ),
    formats: v.pipe(
      v.array(Format),
      v.maxLength(formats.length),
      v.transform(values => [...new Set(values)]),
    ),
    layout: v.picklist(layouts),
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
export const Settings = v.object({
  quality: QualityPreferenceSchema,
  filenameTemplate: FilenameTemplateSchema,
  gifDownloadFormat: GifDownloadFormatSchema,
  saveAs: v.boolean(),
})

/**
 * Metadata shared by incoming and stored posts. Timestamps are normalized
 * to UTC and text completeness distinguishes summaries from full posts.
 */
const PostFields = {
  ...ArchiveProfileSchema.entries,
  id: PostIdSchema,
  kind: v.picklist(kinds),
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
  ...PostFields,
  media: v.pipe(v.array(MediaItemSchema), v.maxLength(16)),
})

/**
 * Indexed post metadata with a task-specific sort key and filter result.
 * Media outputs are stored separately.
 */
export const StoredArchivePostSchema = v.object({
  ...PostFields,
  schemaVersion: v.literal(1),
  taskId: Token,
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
  position: Count,
  /**
   * Posts currently eligible for the archive after filtering.
   * @default 0
   */
  selected: v.optional(Count, 0),
  earliest: v.optional(v.string()),
  latest: v.optional(v.string()),
  undated: Count,
  cursor: v.optional(v.pipe(v.string(), v.maxLength(4096))),
  /**
   * Cursor hashes used to detect repeated pages within the current window.
   */
  seen: v.array(v.string()),
  /**
   * API requests charged to the budget, including the request in flight.
   */
  used: Count,
  budget: Count,
  /**
   * Exclusive end of the current search window in epoch milliseconds.
   */
  before: Count,
  /**
   * Original cutoff in epoch milliseconds, retained as the search moves back.
   */
  upper: v.optional(Count),
  /**
   * Inclusive lower bound for the scan in epoch milliseconds.
   */
  after: Count,
  /**
   * Number of API time windows whose pages have been exhausted.
   */
  windows: Count,
  /**
   * Earliest time to resume after rate limiting, in epoch milliseconds.
   */
  retryAt: v.optional(Count),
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
  id: Token,
  profile: ArchiveProfileSchema,
  source: Source,
  options: ArchiveOptionsSchema,
  settings: Settings,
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
  run: Token,
  /**
   * Sort key of the single media item selected for retry.
   */
  retrySort: v.optional(v.string()),
  tabId: v.optional(Count),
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
  created: Count,
  /**
   * Last task update in epoch milliseconds.
   */
  updated: Count,
  checkpoint: ArchiveCheckpointSchema,
  counts: v.object({
    waiting: Count,
    queued: Count,
    saved: Count,
    excluded: Count,
    skipped: Count,
    unavailable: Count,
    failed: Count,
    review: Count,
    duplicate: Count,
  }),
  /**
   * Total bytes saved by this task, excluding reused files.
   */
  bytes: Count,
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
export const RelativePath = v.pipe(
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
  path: RelativePath,
  bytes: Count,
  /**
   * Time the save was recorded, in epoch milliseconds.
   */
  savedAt: Count,
  nativeId: v.optional(Count),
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
  taskId: Token,
  postId: PostIdSchema,
  sourcePostId: v.optional(PostIdSchema),
  index: MediaIndexSchema,
  format: Format,
  sort: v.string(),
  key: ArchiveFileRecordSchema.entries.key,
  status: Status,
  attempts: Count,
  /**
   * Earliest automatic retry time in epoch milliseconds.
   */
  retryAt: v.optional(Count),
  directory: DirectorySchema,
  submission: v.optional(Token),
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
export type Profile = v.InferOutput<typeof ArchiveProfileSchema>

/**
 * Source post before task filters and output selection are applied.
 */
export type ArchivePost = v.InferOutput<typeof ArchivePostSchema>

/**
 * Post metadata retained for archive queries and exports.
 */
export type StoredPost = v.InferOutput<typeof StoredArchivePostSchema>

/**
 * Validated collection scope, filters and output preferences.
 */
export type ArchiveOptions = v.InferOutput<typeof ArchiveOptionsSchema>

/**
 * Resumable archive task with its settings and progress snapshot.
 */
export type Task = v.InferOutput<typeof ArchiveTaskSchema>

/**
 * Archive item tracked from selection through download and retries.
 */
export type Media = v.InferOutput<typeof ArchiveMediaRecordSchema>

/**
 * Saved output used to recognize files already archived for this account.
 */
export type SavedFile = v.InferOutput<typeof ArchiveFileRecordSchema>
