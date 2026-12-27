import * as v from 'valibot'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { readField } from '~/utils/video/entities'
import { extractRelationships, parseRelationships } from './model'

/**
 * Never split an oversized selection into implicit additional batches.
 */
export const UNFOLLOW_LIMIT = 10

/**
 * Only these profile documents need fresh relationship evidence.
 */
export const UNFOLLOW_FRAGMENT = '#xtk-unfollow-'

/**
 * Bind each settings command to a specific document, viewer and target.
 */
export const UnfollowRequestSchema = v.strictObject({
  type: v.literal('unfollow'),
  phase: v.picklist(['prepare', 'commit', 'result', 'check']),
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
    kind: v.literal('success'),
    id: PostIdSchema,
    handle: AuthorSchema,
    at: v.number(),
  }),
  v.object({ kind: v.literal('limited') }),
  v.object({ kind: v.literal('failed') }),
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
      ? { kind: 'success', id: item.id, handle: item.handle, at }
      : { kind: 'failed' }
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
