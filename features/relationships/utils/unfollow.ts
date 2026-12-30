import * as v from 'valibot'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { readField } from '~/utils/video/entities'
import { UNFOLLOW_PHASES, UNFOLLOW_RESULTS } from '../constants/following'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { extractRelationships, parseRelationships } from './model'

/**
 * Bind each settings command to a specific document, viewer and target.
 */
export const UnfollowRequestSchema = v.strictObject({
  type: v.literal(RELATIONSHIP_MESSAGES.unfollow),
  phase: v.picklist(Object.values(UNFOLLOW_PHASES)),
  viewer: ViewerSchema,
  id: PostIdSchema,
  handle: AuthorSchema,
  token: v.pipe(v.string(), v.uuid()),
})

/**
 * Only explicit outgoing relationships can enable the native button.
 */
export const UnfollowEvidenceSchema = v.variant('kind', [
  v.object({
    kind: v.literal('profile'),
    id: PostIdSchema,
    handle: AuthorSchema,
    eligible: v.boolean(),
  }),
  v.object({
    kind: v.literal(UNFOLLOW_RESULTS.success),
    id: PostIdSchema,
    handle: AuthorSchema,
    at: v.number(),
  }),
  v.object({ kind: v.literal(UNFOLLOW_RESULTS.limited) }),
  v.object({ kind: v.literal(UNFOLLOW_RESULTS.failed) }),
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
      eligible: item.following === true && item.followedBy === false,
    }
  }
}
