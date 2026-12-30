import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { DownloadStateSchema } from '~/schemas/download/status'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { SafeIntegerSchema } from '~/schemas/shared/number'

/**
 * The account operating X, independent of the author being viewed.
 */
export const ViewerSchema = v.strictObject({
  viewerId: PostIdSchema,
  handle: AuthorSchema,
})

/**
 * Verified account identity for a single X document.
 */
export type Viewer = v.InferOutput<typeof ViewerSchema>

/**
 * Explicit consent and collection scope, stored separately for each viewer.
 */
export const BrowsingHistoryPreferencesSchema = v.strictObject({
  ...ViewerSchema.entries,
  enabled: v.boolean(),
  paused: v.boolean(),
  excerpts: v.boolean(),
  playback: v.boolean(),
  days: v.picklist([7, 30, 90]),
  revision: SafeIntegerSchema,
})

/**
 * Per-account local preferences.
 */
export type BrowsingHistoryPreferences = v.InferOutput<
  typeof BrowsingHistoryPreferencesSchema
>

/**
 * Calendar date at the time of the visit, independent of later timezone changes.
 */
export const DaySchema = v.pipe(v.string(), v.isoDate())
/**
 * Bounded media metadata without source URLs.
 */
export const MediaSchema = v.strictObject({
  kind: v.picklist([
    MEDIA_KINDS.video,
    MEDIA_KINDS.photo,
    MEDIA_KINDS.animatedGif,
    MEDIA_KINDS.replay,
  ]),
  id: v.optional(PostIdSchema),
  durationMs: v.optional(v.pipe(SafeIntegerSchema, v.minValue(1))),
})

/**
 * Sanitized fields captured from the outer post only.
 */
export const PostSchema = v.strictObject({
  postId: PostIdSchema,
  author: v.optional(AuthorSchema),
  excerpt: v.optional(
    v.pipe(
      v.string(),
      v.check(text => Array.from(text).length <= 280),
    ),
  ),
  media: v.pipe(v.array(MediaSchema), v.maxLength(100)),
  source: v.picklist(['home', 'search', 'profile', 'detail', 'other']),
})

/**
 * An observation sent once after a foreground interaction qualifies.
 */
export const ObservationSchema = v.strictObject({
  ...PostSchema.entries,
  viewerId: PostIdSchema,
  revision: SafeIntegerSchema,
  at: SafeIntegerSchema,
  action: v.picklist(['view', 'open', 'play']),
  center: v.boolean(),
})

/**
 * Unmerged event after validation.
 */
export type Observation = v.InferOutput<typeof ObservationSchema>

/**
 * One post per viewer and calendar day, with independent behavior timestamps.
 */
export const VisitSchema = v.strictObject({
  ...PostSchema.entries,
  viewerId: PostIdSchema,
  day: DaySchema,
  first: SafeIntegerSchema,
  last: SafeIntegerSchema,
  opened: v.optional(SafeIntegerSchema),
  played: v.optional(SafeIntegerSchema),
})

/**
 * Daily aggregate used by the timeline.
 */
export type Visit = v.InferOutput<typeof VisitSchema>

/**
 * Persisted identity of a queue item, excluding URLs, paths and progress.
 */
export const LinkSchema = v.strictObject({
  viewerId: PostIdSchema,
  postId: PostIdSchema,
  queueId: SafeIntegerSchema,
  startedAt: SafeIntegerSchema,
  index: SafeIntegerSchema,
  kind: v.picklist([
    MEDIA_KINDS.video,
    MEDIA_KINDS.photo,
    MEDIA_KINDS.animatedGif,
    MEDIA_KINDS.poster,
  ]),
  mediaId: v.optional(PostIdSchema),
})

/**
 * Join key verified against the current download snapshot.
 */
export type DownloadLink = v.InferOutput<typeof LinkSchema>

/**
 * Live task details exposed to the read-only history view.
 */
export const LinkedTaskSchema = v.strictObject({
  ...LinkSchema.entries,
  id: SafeIntegerSchema,
  state: DownloadStateSchema,
  format: v.pipe(v.string(), v.maxLength(10)),
  percent: v.optional(v.number()),
})

/**
 * Sanitized current download with verified ownership.
 */
export type LinkedTask = v.InferOutput<typeof LinkedTaskSchema>

/**
 * Inclusive date limits and optional post scope for previews and cleanup.
 */
export const RangeSchema = v.strictObject({
  from: v.optional(DaySchema),
  to: v.optional(DaySchema),
  postId: v.optional(PostIdSchema),
})

/**
 * Cleanup range within exactly one account.
 */
export type VisitRange = v.InferOutput<typeof RangeSchema>

/**
 * Combined search constraints, with empty strings for inactive choices.
 */
export const VisitFiltersSchema = v.strictObject({
  ...RangeSchema.entries,
  query: v.pipe(v.string(), v.maxLength(500)),
  kind: v.picklist([
    '',
    'text',
    MEDIA_KINDS.photo,
    MEDIA_KINDS.video,
    MEDIA_KINDS.animatedGif,
    MEDIA_KINDS.replay,
  ]),
  behavior: v.picklist(['', 'opened', 'played', 'downloaded']),
})

/**
 * Active timeline filters.
 */
export type VisitFilters = v.InferOutput<typeof VisitFiltersSchema>
