import * as v from 'valibot'
import { UserIdSchema } from '~/schemas/shared/identity'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { CIRCLE_MESSAGES } from './messageTypes'
import {
  CIRCLE_FRAGMENT,
  CIRCLE_INTERACTION_KINDS,
  CIRCLE_PARTICIPANT_LIMITS,
  CircleCapturePageSchema,
  CircleDateRangeSchema,
  CircleInteractionSchema,
  CircleProfileSchema,
  MAX_CIRCLE_EXCLUDED_USERS,
} from './model'

/**
 * Signals accepted by the isolated listener and the background poller.
 */
export const CircleCaptureSignalSchema = v.strictObject({
  marker: v.pipe(v.string(), v.startsWith(CIRCLE_FRAGMENT), v.maxLength(100)),
  viewer: v.optional(ViewerSchema),
  profile: v.optional(CircleProfileSchema),
  page: v.optional(CircleCapturePageSchema),
  error: v.optional(
    v.picklist([
      'rateLimit',
      'invalid',
      'accountChanged',
      'detached',
      'denied',
    ]),
  ),
})
/**
 * Control commands are accepted only from extension pages.
 */
export const CircleCommandSchema = v.variant('type', [
  v.strictObject({
    type: v.literal(CIRCLE_MESSAGES.progress),
    ownerId: UserIdSchema,
  }),
  v.strictObject({ type: v.literal(CIRCLE_MESSAGES.accounts) }),
  v.strictObject({
    type: v.literal(CIRCLE_MESSAGES.start),
    viewer: ViewerSchema,
    range: CircleDateRangeSchema,
  }),
  v.strictObject({
    type: v.literal(CIRCLE_MESSAGES.cancel),
    runId: v.pipe(v.string(), v.uuid()),
  }),
  v.strictObject({
    type: v.literal(CIRCLE_MESSAGES.clear),
    ownerId: UserIdSchema,
  }),
  v.strictObject({
    type: v.literal(CIRCLE_MESSAGES.cancelQuery),
    requestId: v.pipe(v.string(), v.uuid()),
  }),
  v.strictObject({
    type: v.literal(CIRCLE_MESSAGES.query),
    requestId: v.optional(v.pipe(v.string(), v.uuid())),
    ownerId: UserIdSchema,
    range: CircleDateRangeSchema,
    direction: v.optional(CircleInteractionSchema.entries.direction),
    kinds: v.optional(
      v.pipe(
        v.array(CircleInteractionSchema.entries.kind),
        v.maxLength(CIRCLE_INTERACTION_KINDS.length),
      ),
    ),
    limit: v.optional(v.picklist(CIRCLE_PARTICIPANT_LIMITS)),
    excludedIds: v.optional(
      v.pipe(v.array(UserIdSchema), v.maxLength(MAX_CIRCLE_EXCLUDED_USERS)),
    ),
  }),
])
/**
 * Filters shared by storage and aggregation.
 */
export type CircleQuery = Omit<
  Extract<
    v.InferOutput<typeof CircleCommandSchema>,
    { type: typeof CIRCLE_MESSAGES.query }
  >,
  'type' | 'requestId'
>
