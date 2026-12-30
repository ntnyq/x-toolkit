import * as v from 'valibot'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { SignalsSchema } from '~/features/visibility/utils/profile'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { ImageUrlSchema } from '~/schemas/shared/media'
import { ARCHIVE_MESSAGES } from './messageTypes'
import {
  ArchiveMediaFormatSchema,
  ArchiveMediaRecordSchema,
  ArchiveMediaStatusSchema,
  ArchiveOptionsSchema,
  ArchivePostSchema,
  ArchiveProfileSchema,
  ArchiveSourceSchema,
  ArchiveTaskSchema,
  NonNegativeIntegerSchema,
  RelativePathSchema,
  StoredArchivePostSchema,
  UuidSchema,
} from './model'

/**
 * Identifies the scan run receiving posts from this profile tab and whether
 * the content script should forward post text.
 */
export const Binding = v.object({
  id: UuidSchema,
  run: UuidSchema,
  profile: ArchiveProfileSchema,
  text: v.boolean(),
})

/**
 * A page capture carries the profile route so the content script can discard
 * posts delivered after navigation.
 */
export const CapturedProfile = v.object({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.literal(CAPTURE_MESSAGES.profile),
  signals: v.optional(SignalsSchema),
  route: v.string(),
  profile: ArchiveProfileSchema,
  posts: v.pipe(v.array(ArchivePostSchema), v.maxLength(100)),
})

/**
 * Limit page captures and local imports to 100 posts before parsing each post.
 */
const Batch = v.pipe(
  v.custom<unknown[]>(Array.isArray),
  v.maxLength(100),
  v.array(ArchivePostSchema),
)

/**
 * Number of API requests allocated when starting or extending a scan.
 */
const Budget = v.pipe(
  NonNegativeIntegerSchema,
  v.minValue(1),
  v.maxValue(10000),
)

/**
 * SHA-256 digest of the account ID, metadata hashes and file inventory used
 * to match a reselected local archive to its checkpoint.
 */
export const Fingerprint = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))

/**
 * Optional user-supplied API bearer token. The manager keeps it in memory
 * for the scan and omits it from stored tasks.
 */
const Access = v.optional(
  v.pipe(v.string(), v.regex(/^[\u{21}-\u{7E}]{10,4096}$/u)),
)

/**
 * Commands accepted by the archive manager for a task or its account.
 */
export const ARCHIVE_TASK_ACTIONS = [
  'pause',
  'resume',
  'finish',
  'start',
  'suspend',
  'cancel',
  'retry',
  'delete',
  'deleteAccount',
  'check',
  'refill',
] as const

/**
 * Each archive operation accepts only its own fields. Capture and local
 * import messages carry the run ID so the manager can reject stale work.
 */
export const ArchiveRequestSchema = v.variant('type', [
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.detach),
    id: UuidSchema,
    run: UuidSchema,
  }),
  v.strictObject({ type: v.literal(ARCHIVE_MESSAGES.open) }),
  v.strictObject({ type: v.literal(ARCHIVE_MESSAGES.getTasks) }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.capturePosts),
    id: UuidSchema,
    run: UuidSchema,
    posts: Batch,
  }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.create),
    profile: ArchiveProfileSchema,
    source: ArchiveSourceSchema,
    options: ArchiveOptionsSchema,
    tabId: v.optional(NonNegativeIntegerSchema),
    budget: Budget,
    access: Access,
    fingerprint: v.optional(Fingerprint),
  }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.action),
    id: UuidSchema,
    action: v.picklist(ARCHIVE_TASK_ACTIONS),
    tabId: v.optional(NonNegativeIntegerSchema),
    budget: v.optional(Budget),
    access: Access,
    fingerprint: v.optional(Fingerprint),
  }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.page),
    id: UuidSchema,
    offset: NonNegativeIntegerSchema,
    status: v.optional(ArchiveMediaStatusSchema),
    format: v.optional(ArchiveMediaFormatSchema),
    posts: v.optional(v.boolean()),
    previews: v.optional(v.boolean()),
  }),
  v.strictObject({ type: v.literal(ARCHIVE_MESSAGES.focus), id: UuidSchema }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.selectPage),
    id: UuidSchema,
    sorts: v.pipe(
      v.array(v.pipe(v.string(), v.maxLength(128))),
      v.nonEmpty(),
      v.maxLength(50),
      v.check(keys => new Set(keys).size === keys.length),
    ),
    selected: v.boolean(),
  }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.select),
    id: UuidSchema,
    sort: v.pipe(v.string(), v.maxLength(128)),
    fingerprint: v.optional(Fingerprint),
    action: v.picklist(['toggle', 'retry', 'force']),
  }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.local),
    id: UuidSchema,
    run: UuidSchema,
    position: NonNegativeIntegerSchema,
    posts: Batch,
    end: v.boolean(),
  }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.claim),
    id: UuidSchema,
    run: UuidSchema,
    fingerprint: Fingerprint,
  }),
  v.strictObject({
    type: v.literal(ARCHIVE_MESSAGES.saved),
    id: UuidSchema,
    run: UuidSchema,
    submission: UuidSchema,
    result: v.optional(
      v.object({
        /**
         * A completed save without a verified archive path needs review.
         */
        path: v.optional(RelativePathSchema),
        bytes: NonNegativeIntegerSchema,
        nativeId: NonNegativeIntegerSchema,
      }),
    ),
    missing: v.boolean(),
  }),
  v.strictObject({ type: v.literal(ARCHIVE_MESSAGES.forget) }),
])

/**
 * Archive operations can acknowledge success alone or return task, profile
 * or page data. A failure may omit the error code.
 */
export const ArchiveResponseSchema = v.variant('ok', [
  v.object({
    ok: v.literal(true),
    tasks: v.optional(v.array(ArchiveTaskSchema)),
    task: v.optional(ArchiveTaskSchema),
    profile: v.optional(ArchiveProfileSchema),
    tabId: v.optional(NonNegativeIntegerSchema),
    items: v.optional(v.array(ArchiveMediaRecordSchema)),
    posts: v.optional(v.array(StoredArchivePostSchema)),
    total: v.optional(NonNegativeIntegerSchema),
    previews: v.optional(v.record(v.string(), ImageUrlSchema)),
  }),
  v.object({ ok: v.literal(false), error: v.optional(v.string()) }),
])

/**
 * Validated archive command narrowed by its message type.
 */
export type ArchiveRequest = v.InferOutput<typeof ArchiveRequestSchema>

/**
 * Archive reply narrowed by the success flag before reading result data.
 */
export type ArchiveResponse = v.InferOutput<typeof ArchiveResponseSchema>
