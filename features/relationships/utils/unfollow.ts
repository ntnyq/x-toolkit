import * as v from 'valibot'
import { AuthorSchema, UserIdSchema } from '~/schemas/shared/identity'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { readField } from '~/utils/video/entities'
import {
  UNFOLLOW_PHASES,
  UNFOLLOW_RESULTS,
  UNFOLLOW_SIGNALS,
} from '../constants/following'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { extractRelationships, parseRelationships } from './model'
import type { UnfollowOperation } from '../types/following'

/**
 * Search the complete history before pagination, preserving newest-first order.
 * @param operations - All attempts for the selected viewer.
 * @param query - Case-insensitive handle fragment with an optional leading @.
 * @param outcomes - Accepted results, or an empty list for all results.
 * @returns Visible matches and record counts scoped only to the handle search.
 */
export function filterUnfollowHistory(
  operations: UnfollowOperation[],
  query: string,
  outcomes: readonly UnfollowOperation['outcome'][],
) {
  const handle = query.trim().replace(/^@/, '').toLowerCase()

  const counts: Record<UnfollowOperation['outcome'], number> = {
    failed: 0,
    limited: 0,
    skipped: 0,
    success: 0,
    unconfirmed: 0,
  }
  const matches: UnfollowOperation[] = []
  let total = 0

  for (const item of operations) {
    if (handle && !item.handle.toLowerCase().includes(handle)) {
      continue
    }

    // Count attempts before applying result filters or deduplicating retries.
    total++
    counts[item.outcome]++

    if (!outcomes.length || outcomes.includes(item.outcome)) {
      matches.push(item)
    }
  }

  return {
    counts,
    matches,
    total,
  }
}

/**
 * Bind each background command to a specific document, viewer and target.
 */
export const UnfollowRequestSchema = v.strictObject({
  type: v.literal(RELATIONSHIP_MESSAGES.unfollow),
  phase: v.picklist(Object.values(UNFOLLOW_PHASES)),
  viewer: ViewerSchema,
  id: UserIdSchema,
  handle: AuthorSchema,
  token: v.pipe(v.string(), v.uuid()),
})

/**
 * Only explicit outgoing relationships can enable the native button.
 */
export const UnfollowEvidenceSchema = v.variant('kind', [
  v.object({
    kind: v.literal('profile'),
    id: UserIdSchema,
    handle: AuthorSchema,
    eligible: v.boolean(),
    following: v.optional(v.boolean()),
    followedBy: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal(UNFOLLOW_RESULTS.success),
    id: UserIdSchema,
    handle: AuthorSchema,
    at: v.number(),
  }),
  v.object({ kind: v.literal(UNFOLLOW_RESULTS.limited) }),
  v.object({ kind: v.literal(UNFOLLOW_RESULTS.failed) }),
  v.object({ kind: v.literal(UNFOLLOW_SIGNALS.network) }),
])

/**
 * Reduce a native response to the fields needed for this profile.
 * @param path - X API pathname.
 * @param payload - Existing response body.
 * @param at - Request start time in milliseconds.
 * @returns Profile eligibility or a confirmed native action.
 */
export function getUnfollowEvidence(
  path: string,
  payload: unknown,
  at: number,
): v.InferOutput<typeof UnfollowEvidenceSchema> | undefined {
  if (/\/friendships\/destroy\.json$/.test(path)) {
    const item = parseRelationships(path, payload, at)[0]

    return item
      ? { kind: UNFOLLOW_RESULTS.success, id: item.id, handle: item.handle, at }
      : { kind: UNFOLLOW_RESULTS.failed }
  }

  if (!/\/(?:UserByScreenName|UserByRestId)$/.test(path)) {
    return
  }

  const user =
    readField(payload, 'data', 'user', 'result')
    ?? readField(payload, 'data', 'user_result_by_screen_name', 'result')
  const item = extractRelationships(user, at).find(
    entry => entry.id === readField(user, 'rest_id'),
  )

  if (item) {
    return {
      kind: 'profile',
      id: item.id,
      handle: item.handle,
      following: item.following,
      followedBy: item.followedBy,
      eligible: item.following === true && item.followedBy === false,
    }
  }
}
