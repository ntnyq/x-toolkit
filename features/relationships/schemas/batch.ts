import * as v from 'valibot'
import { AuthorSchema, UserIdSchema } from '~/schemas/shared/identity'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { BATCH_ACTIONS } from '../constants/batch'
import {
  HISTORY_LIMIT,
  UNFOLLOW_OUTCOMES,
  UNFOLLOW_SIGNALS,
} from '../constants/following'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { SyncPreferencesSchema } from './syncPreferences'
import { UnfollowPreferencesSchema } from './unfollow'
import type { UnfollowPauseReason } from '../constants/following'

/**
 * Exclude display data and bound the entire queue by the history capacity before reading storage.
 */
const TargetsSchema = v.pipe(
  v.array(v.strictObject({ handle: AuthorSchema, id: UserIdSchema })),
  v.minLength(1),
  v.maxLength(HISTORY_LIMIT),
)

/**
 * Confirmation binds the exact selection to a complete snapshot and both policies.
 */
export const StartBatchSchema = v.strictObject({
  at: v.number(),
  preferences: UnfollowPreferencesSchema,
  // Only explicit history selections may span multiple batches.
  retryAll: v.optional(v.literal(true)),
  retrySelected: v.optional(v.literal(true)),
  // History retries bind every target to its latest eligible attempt.
  retryTokens: v.optional(
    v.pipe(
      v.array(v.pipe(v.string(), v.uuid())),
      v.minLength(1),
      v.maxLength(HISTORY_LIMIT),
    ),
  ),
  syncPreferences: SyncPreferencesSchema,
  targets: TargetsSchema,
  type: v.literal(RELATIONSHIP_MESSAGES.startBatch),
  viewer: ViewerSchema,
})

/**
 * Only a token-bound history selection can exceed one batch.
 * @param command - Parsed request or persisted confirmation.
 * @returns Whether the selection fits its execution mode.
 */
export function isValidBatchSize(
  command: v.InferOutput<typeof StartBatchSchema>,
) {
  if (command.retryAll && command.retrySelected) {
    return false
  }

  return command.retryAll || command.retrySelected
    ? command.retryTokens?.length === command.targets.length
    : command.targets.length <= command.preferences.limit
}

/**
 * A popup may control an existing batch but cannot supply targets.
 */
export const ControlBatchSchema = v.strictObject({
  action: v.picklist(Object.values(BATCH_ACTIONS)),
  id: v.pipe(v.string(), v.uuid()),
  type: v.literal(RELATIONSHIP_MESSAGES.controlBatch),
})

/**
 * Outcomes correspond to the prefix of targets already processed in order.
 */
export const UnfollowJobSchema = v.object({
  countdown: v.number(),
  id: v.pipe(v.string(), v.uuid()),
  isCancelling: v.boolean(),
  isFinished: v.boolean(),
  isLimited: v.boolean(),
  isPaused: v.boolean(),
  isRestored: v.optional(v.boolean()),
  outcomes: v.array(v.picklist(Object.values(UNFOLLOW_OUTCOMES))),
  pauseReason: v.optional(
    v.picklist([
      UNFOLLOW_SIGNALS.network,
      UNFOLLOW_SIGNALS.timeout,
    ] satisfies UnfollowPauseReason[]),
  ),
  stopped: v.boolean(),
  targets: TargetsSchema,
  viewer: ViewerSchema,
})

/**
 * Session view shared by settings and the toolbar.
 */
export type UnfollowJob = v.InferOutput<typeof UnfollowJobSchema>

/**
 * Process unresolved profiles before untouched targets, including after restart.
 * @param job - Live progress in the confirmed target order.
 * @returns Index of the next profile, or the batch size once resolved.
 */
export function getNextUnfollowIndex(job: UnfollowJob) {
  const index = job.outcomes.indexOf(UNFOLLOW_OUTCOMES.unconfirmed)

  return index === -1 ? job.outcomes.length : index
}

/**
 * Only reviewed identities, policies and committed outcomes survive browser exit.
 * A checkpoint preserves the confirmed queue without repeating a target.
 */
export const BatchCheckpointSchema = v.pipe(
  v.object({
    command: StartBatchSchema,
    id: UnfollowJobSchema.entries.id,
    outcomes: UnfollowJobSchema.entries.outcomes,
    // Older queues have no deadline and resume with their existing behavior.
    nextAllowedAt: v.optional(
      v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    ),
  }),
  v.check(
    ({ command, outcomes }) =>
      isValidBatchSize(command)
      && outcomes.length <= command.targets.length
      && new Set(command.targets.map(target => target.id)).size
        === command.targets.length,
  ),
)

/**
 * Durable progress keyed by the original confirmation identifier.
 */
export type BatchCheckpoint = v.InferOutput<typeof BatchCheckpointSchema>
