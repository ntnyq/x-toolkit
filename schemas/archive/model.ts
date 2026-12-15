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

export const UserIdSchema = PostIdSchema
export const ArchiveProfileSchema = v.object({
  userId: UserIdSchema,
  author: AuthorSchema,
})
export const Count = v.pipe(SafeIntegerSchema, v.minValue(0))
export const Token = v.pipe(v.string(), v.uuid())
export const kinds = ['original', 'reply', 'repost', 'quote'] as const
export const formats = [
  'photo',
  'video',
  'animated_gif',
  'poster',
  'replay',
] as const
export const sources = ['page', 'timeline', 'search', 'local'] as const
export const layouts = ['month', 'author', 'format', 'post'] as const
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
export const Source = v.picklist(sources)
export const Format = v.picklist(formats)
export const Status = v.picklist(states)
export const Day = v.pipe(
  v.string(),
  v.isoDate(),
  v.check(
    day =>
      Number.isFinite(Date.parse(day))
      && new Date(day).toISOString().startsWith(day),
  ),
)
const Zone = v.pipe(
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
    stream: v.boolean(),
    text: v.boolean(),
    skip: v.boolean(),
  }),
  v.check(
    o =>
      !!(o.text || o.formats.length)
      && (!o.stream || o.scope.mode !== 'latest')
      && (o.scope.mode !== 'dateRange' || o.scope.start <= o.scope.end),
  ),
)
export const Settings = v.object({
  quality: QualityPreferenceSchema,
  filenameTemplate: FilenameTemplateSchema,
  gifDownloadFormat: GifDownloadFormatSchema,
  saveAs: v.boolean(),
})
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

export const ArchivePostSchema = v.object({
  ...PostFields,
  media: v.pipe(v.array(MediaItemSchema), v.maxLength(16)),
})
export const StoredArchivePostSchema = v.object({
  ...PostFields,
  schemaVersion: v.literal(1),
  taskId: Token,
  sort: v.string(),
  eligible: v.boolean(),
})
export const ArchiveCheckpointSchema = v.object({
  position: Count,
  selected: v.optional(Count, 0),
  earliest: v.optional(v.string()),
  latest: v.optional(v.string()),
  undated: Count,
  cursor: v.optional(v.pipe(v.string(), v.maxLength(4096))),
  seen: v.array(v.string()),
  used: Count,
  budget: Count,
  before: Count,
  upper: v.optional(Count),
  after: Count,
  windows: Count,
  retryAt: v.optional(Count),
  fingerprint: v.optional(v.string()),
})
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
  run: Token,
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
  created: Count,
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
  bytes: Count,
})
export const DirectorySchema = v.pipe(
  v.string(),
  v.regex(
    /^X-Toolkit\/\w{1,31}\/(?:(?:\d{4}\/(?:0[1-9]|1[0-2])|undated|photo|video|animated_gif|poster|replay|\d{1,25})\/)?$/,
  ),
)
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
export const ArchiveFileRecordSchema = v.object({
  schemaVersion: v.literal(1),
  key: v.pipe(v.string(), v.regex(/^\d{1,25}:[a-f0-9]{64}$/)),
  path: RelativePath,
  bytes: Count,
  savedAt: Count,
  nativeId: v.optional(Count),
  actual: v.optional(v.pipe(v.string(), v.maxLength(60))),
})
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
export type Profile = v.InferOutput<typeof ArchiveProfileSchema>
export type ArchivePost = v.InferOutput<typeof ArchivePostSchema>
export type StoredPost = v.InferOutput<typeof StoredArchivePostSchema>
export type ArchiveOptions = v.InferOutput<typeof ArchiveOptionsSchema>
export type Task = v.InferOutput<typeof ArchiveTaskSchema>
export type Media = v.InferOutput<typeof ArchiveMediaRecordSchema>
export type SavedFile = v.InferOutput<typeof ArchiveFileRecordSchema>
