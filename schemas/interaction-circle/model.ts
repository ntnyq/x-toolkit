import * as v from 'valibot'
import {
  AuthorSchema,
  PostIdSchema,
  UserIdSchema,
} from '~/schemas/shared/identity'
import { SafeIntegerSchema } from '~/schemas/shared/number'

/**
 * Tolerate a minute of clock skew between X and the browser.
 */
export const MAX_CIRCLE_CLOCK_SKEW_MS = 60000

/**
 * Maximum retention and custom calendar window, including today.
 */
export const CIRCLE_RETENTION_DAYS = 90
/**
 * Peer counts offered for the image, excluding the owner.
 */
export const CIRCLE_PARTICIPANT_LIMITS = [50, 100, 200, 500, 1000] as const
/**
 * Scan order, with direct replies and mentions first.
 */
export const CIRCLE_SOURCES = [
  'replies',
  'mentions',
  'posts',
  'reposts',
  'notifications',
] as const
/**
 * Earlier kinds take precedence for the same action and peer.
 */
export const CIRCLE_INTERACTION_KINDS = [
  'reply',
  'quote',
  'repost',
  'mention',
] as const
/**
 * Route bound to a single temporary document.
 */
export type CircleSource = (typeof CIRCLE_SOURCES)[number]
/**
 * Positive Unix milliseconds within the JavaScript Date range.
 */
const TimeSchema = v.pipe(
  SafeIntegerSchema,
  v.minValue(1),
  v.maxValue(8640000000000000),
)

/**
 * Half-open query interval, independent of the browser's current UTC offset.
 */
export const CircleDateRangeSchema = v.pipe(
  v.strictObject({ startMs: TimeSchema, endMs: TimeSchema }),
  v.check(range => range.startMs < range.endMs),
)

/**
 * Public directory fields allowed to leave the page.
 */
export const CircleProfileSchema = v.strictObject({
  userId: UserIdSchema,
  handle: v.optional(AuthorSchema),
  avatarUrl: v.optional(
    v.pipe(
      v.string(),
      v.maxLength(2048),
      v.regex(/^https:\/\/pbs\.twimg\.com\/profile_images\/[\w./-]+$/),
    ),
  ),
})
/**
 * Action timestamp belongs to the outer post.
 */
export const CircleInteractionSchema = v.strictObject({
  actionPostId: PostIdSchema,
  peerId: UserIdSchema,
  direction: v.picklist(['incoming', 'outgoing']),
  kind: v.picklist(CIRCLE_INTERACTION_KINDS),
  occurredAtMs: TimeSchema,
})

/**
 * A bounded response without raw posts or pagination tokens.
 */
export const CircleCapturePageSchema = v.strictObject({
  posts: v.pipe(
    v.array(v.strictObject({ id: PostIdSchema, time: TimeSchema })),
    v.maxLength(500),
  ),
  events: v.pipe(v.array(CircleInteractionSchema), v.maxLength(2000)),
  profiles: v.pipe(v.array(CircleProfileSchema), v.maxLength(1000)),
  advanced: v.boolean(),
  terminal: v.boolean(),
  excluded: v.pipe(SafeIntegerSchema, v.minValue(0), v.maxValue(40000)),
})

/**
 * Sanitized page before assigning the trusted owner and source.
 */
export type CircleCapturePage = v.InferOutput<typeof CircleCapturePageSchema>
/**
 * Marker scoped to a background-created run.
 */
export const CIRCLE_FRAGMENT = '#xtk-circle-'

/**
 * Default number of peers shown in a new picture.
 */
export const DEFAULT_CIRCLE_PARTICIPANT_LIMIT = 200
/**
 * Maximum number of omitted peers per ranking query.
 */
export const MAX_CIRCLE_EXCLUDED_USERS = 1000
