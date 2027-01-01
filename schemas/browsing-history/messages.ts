import * as v from 'valibot'
import { DUPLICATE_WINDOWS } from '~/features/browsing/constants'
import { FingerprintSchema } from '~/features/browsing/utils/duplicates'
import { ActivitySchema } from '~/features/browsing/utils/model'
import {
  AuthorSchema,
  PostIdSchema,
  UserIdSchema,
} from '~/schemas/shared/identity'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { HISTORY_CHANGES, HISTORY_FIELDS, HISTORY_RESULTS } from './changes'
import { HISTORY_MESSAGES } from './messageTypes'
import {
  BrowsingHistoryPreferencesSchema,
  DaySchema,
  LinkedTaskSchema,
  MediaSchema,
  ObservationSchema,
  RangeSchema,
  VisitFiltersSchema,
  VisitSchema,
} from './model'

/**
 * Background notifications for open history and account views.
 */
export const HistoryChangeSchema = v.object({
  type: v.literal(HISTORY_MESSAGES.changed),
  viewerId: v.string(),
  change: v.picklist(Object.values(HISTORY_CHANGES)),
})

/**
 * Final result returned after trying to locate a visited post.
 */
export const HistoryResultSchema = v.picklist(Object.values(HISTORY_RESULTS))

/**
 * A late capture may only update media on the exact visit already credited.
 */
export const VisitMediaSchema = v.strictObject({
  ...v.pick(ObservationSchema, [
    'viewerId',
    'postId',
    'revision',
    'at',
    'source',
  ]).entries,
  media: v.pipe(v.array(MediaSchema), v.nonEmpty(), v.maxLength(100)),
})

/**
 * Validated media update with the original observation time in milliseconds.
 */
export type VisitMedia = v.InferOutput<typeof VisitMediaSchema>

/**
 * Privileged requests are also checked against the sending surface in the background.
 */
export const HistoryRequestSchema = v.variant('type', [
  ActivitySchema,
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.duplicates),
    viewerId: UserIdSchema,
    scope: v.picklist(Object.values(DUPLICATE_WINDOWS)),
    rows: v.pipe(v.array(FingerprintSchema), v.nonEmpty(), v.maxLength(100)),
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.media),
    event: VisitMediaSchema,
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.pause),
    viewerId: UserIdSchema,
    paused: v.boolean(),
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.scope),
    viewerId: UserIdSchema,
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.record),
    event: ObservationSchema,
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.author),
    viewerId: UserIdSchema,
    author: AuthorSchema,
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.open),
    downloadId: v.optional(SafeIntegerSchema),
    startedAt: v.optional(SafeIntegerSchema),
  }),
  v.strictObject({ type: v.literal(HISTORY_MESSAGES.accounts) }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.count),
    viewerId: UserIdSchema,
    range: RangeSchema,
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.save),
    preferences: BrowsingHistoryPreferencesSchema,
    clear: v.optional(v.boolean()),
    expected: v.optional(SafeIntegerSchema),
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.delete),
    viewerId: UserIdSchema,
    range: RangeSchema,
    expected: SafeIntegerSchema,
    field: v.optional(v.picklist(Object.values(HISTORY_FIELDS))),
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.query),
    viewerId: UserIdSchema,
    filters: VisitFiltersSchema,
    cursor: v.optional(v.tuple([SafeIntegerSchema, PostIdSchema])),
  }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.tasks),
    viewerId: UserIdSchema,
  }),
  v.strictObject({ type: v.literal(HISTORY_MESSAGES.links) }),
  v.strictObject({
    type: v.picklist([HISTORY_MESSAGES.select, HISTORY_MESSAGES.locate]),
    source: v.optional(ObservationSchema.entries.source),
    viewerId: UserIdSchema,
    postId: PostIdSchema,
    day: DaySchema,
  }),
])

/**
 * Supported extension requests.
 */
export type HistoryRequest = v.InferOutput<typeof HistoryRequestSchema>

/**
 * Validated reply from an X tab during a viewer or media handoff.
 */
export const TabSchema = v.strictObject({
  ...ViewerSchema.entries,
  postId: v.optional(PostIdSchema),
  source: ObservationSchema.entries.source,
})

/**
 * Commands reserved for background-to-tab communication.
 */
export const TabRequestSchema = v.union([
  v.strictObject({ type: v.literal(HISTORY_MESSAGES.viewer) }),
  v.strictObject({
    type: v.literal(HISTORY_MESSAGES.invalidate),
    viewerId: UserIdSchema,
    range: v.optional(RangeSchema),
  }),
  v.strictObject({
    type: v.picklist([HISTORY_MESSAGES.focus, HISTORY_MESSAGES.scroll]),
    viewerId: UserIdSchema,
    postId: PostIdSchema,
    completed: v.array(SafeIntegerSchema),
    media: v.pipe(v.array(MediaSchema), v.maxLength(100)),
    expires: SafeIntegerSchema,
  }),
])

/**
 * Bounded history page with the next seek key and source bookmarks.
 */
export const PageSchema = v.strictObject({
  visits: v.pipe(v.array(VisitSchema), v.maxLength(50)),
  total: SafeIntegerSchema,
  positions: v.array(VisitSchema),
  tasks: v.array(LinkedTaskSchema),
  cursor: v.optional(v.tuple([SafeIntegerSchema, PostIdSchema])),
})

/**
 * Accounts with saved preferences or currently confirmed in open X tabs.
 */
export const AccountsSchema = v.array(
  v.strictObject({
    ...BrowsingHistoryPreferencesSchema.entries,
    connected: v.boolean(),
  }),
)
