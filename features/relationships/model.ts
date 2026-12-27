import * as v from 'valibot'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { isRecord } from '~/utils/isRecord'
import { readAuthor, readField } from '~/utils/video/entities'

/**
 * Limit extraction to public timeline, profile and user-list queries.
 */
export const RELATIONSHIP_PATH =
  /\/graphql\/[^/]+\/(?:HomeTimeline|HomeLatestTimeline|TweetDetail|TweetResultByRestId|UserByScreenName|UserByRestId|UserTweets|UserTweetsAndReplies|UserMedia|SearchTimeline|Following|Followers|BlueVerifiedFollowers|VerifiedFollowers|ListLatestTweetsTimeline|ListTimeline|Bookmarks)$/

/**
 * Expire public profile snapshots after one day.
 */
export const MAX_AGE_MS = 86_400_000

/**
 * Request start orders overlapping responses independently of delivery.
 */
const TimestampSchema = v.pipe(
  SafeIntegerSchema,
  v.check(at => at <= Date.now() && at > Date.now() - MAX_AGE_MS),
)

/**
 * Missing fields are unknown and must never imply a negative relationship.
 */
export const RelationshipSchema = v.object({
  id: PostIdSchema,
  handle: AuthorSchema,
  at: TimestampSchema,
  following: v.optional(v.boolean()),
  followedBy: v.optional(v.boolean()),
  followers: v.optional(v.pipe(SafeIntegerSchema, v.minValue(0))),
  actionAt: v.optional(SafeIntegerSchema),
})

/**
 * Validated fields retained for one target user.
 */
export type Relationship = v.InferOutput<typeof RelationshipSchema> & {
  /**
   * Observation times omitted on fresh network records default to the request time.
   */
  followingAt?: number
  /**
   * Last confirmation of the reverse direction.
   */
  followedByAt?: number
  /**
   * Last observation of the follower count.
   */
  followersAt?: number
}

/**
 * Bound each message and reject inconsistent operation timestamps.
 */
export const RelationshipsSchema = v.pipe(
  v.array(
    v.pipe(
      RelationshipSchema,
      v.check(
        item =>
          item.actionAt === undefined
          || (item.actionAt === item.at && item.following !== undefined),
      ),
    ),
  ),
  v.maxLength(100),
)

/**
 * Associate a page batch with the account verified by the content script.
 */
export const UpdateSchema = v.object({
  viewerId: PostIdSchema,
  items: RelationshipsSchema,
})

/**
 * Extract public profile fields or a completed change of direction.
 * @param path - API pathname without query parameters.
 * @param payload - Successful JSON response.
 * @param at - Request start in milliseconds.
 * @returns One validated snapshot per user.
 */
export function parseRelationships(path: string, payload: unknown, at: number) {
  const action = /\/friendships\/(create|destroy)\.json$/.exec(path)?.[1]

  if (action) {
    if (
      !isRecord(payload)
      || payload['error']
      || payload['follow_request_sent']
      || (payload['errors']
        && (!Array.isArray(payload['errors']) || payload['errors'].length))
    ) {
      return []
    }

    // X sometimes echoes the pre-operation following flag.
    const result = v.safeParse(RelationshipSchema, {
      id: payload['id_str'],
      handle: payload['screen_name'],
      following: action === 'create',
      at,
      actionAt: at,
    })

    return result.success ? [result.output] : []
  }

  if (!RELATIONSHIP_PATH.test(path)) {
    return []
  }

  return extractRelationships(payload, at)
}

/**
 * Walk eligible public results once, coalescing repeated author records.
 * @param payload - Public GraphQL data from the network or a streamed page.
 * @param at - Start of the underlying request in milliseconds.
 * @returns Validated snapshots indexed by target ID during extraction.
 */
export function extractRelationships(payload: unknown, at: number) {
  const users = new Map<string, Relationship>()
  const stack: unknown[] = [payload]

  while (stack.length) {
    const user = stack.pop()

    if (Array.isArray(user)) {
      for (const item of user) {
        stack.push(item)
      }

      continue
    }

    if (!isRecord(user)) {
      continue
    }

    if (
      user['rest_id']
      && (user['__typename'] === 'User'
        || user['relationship_perspectives']
        || user['relationship_counts'])
    ) {
      const parsed = v.safeParse(RelationshipSchema, {
        id: user['rest_id'],
        handle: readAuthor(user),
        at,
        following:
          readField(user, 'relationship_perspectives', 'following')
          ?? readField(user, 'legacy', 'following'),
        followedBy:
          readField(user, 'relationship_perspectives', 'followed_by')
          ?? readField(user, 'legacy', 'followed_by'),
        followers:
          readField(user, 'relationship_counts', 'followers')
          ?? readField(user, 'legacy', 'followers_count'),
      })

      if (parsed.success) {
        const item = parsed.output

        if (
          item.following !== undefined
          || item.followedBy !== undefined
          || item.followers !== undefined
        ) {
          users.set(item.id, mergeRelationship(users.get(item.id), item))
        }
      }
    }

    for (const child of Object.values(user)) {
      if (child && typeof child === 'object') {
        stack.push(child)
      }
    }
  }

  return [...users.values()]
}

/**
 * Each field has its own lifetime. Legacy records use their shared request time.
 */
const FIELDS = ['following', 'followedBy', 'followers'] as const

/**
 * Ignore transient server echoes after a completed operation.
 */
export const ACTION_GRACE_MS = 30_000

/**
 * Drop stale fields even when other fields were refreshed recently.
 * @param item - Stored snapshot.
 * @param now - Current wall clock in milliseconds.
 * @returns Remaining observations or undefined when none are live.
 */
export function expireRelationship(item: Relationship, now = Date.now()) {
  let live = item

  for (const field of FIELDS) {
    const key = `${field}At` as const

    if (
      item[field] === undefined
      || (item[key] ?? item.at) > now - MAX_AGE_MS
    ) {
      continue
    }

    if (live === item) {
      live = { ...item }
    }

    delete live[field]
    delete live[key]

    if (field === 'following') {
      delete live.actionAt
    }
  }

  return FIELDS.some(field => live[field] !== undefined) ? live : undefined
}

/**
 * Merge by field time so a count refresh cannot extend a stale relationship.
 * @param current - Existing snapshot for this account and target.
 * @param incoming - Page observation or restored snapshot.
 * @returns Newest valid fields, giving completed operations precedence over echoes.
 */
export function mergeRelationship(
  current: Relationship | undefined,
  incoming: Relationship,
): Relationship {
  if (!current) {
    return incoming
  }

  const latest = current.at > incoming.at ? current : incoming
  const result: Relationship = {
    id: latest.id,
    handle: latest.handle,
    at: latest.at,
  }

  for (const field of FIELDS) {
    const key = `${field}At` as const
    const previous =
      current[field] === undefined ? 0 : (current[key] ?? current.at)
    const next =
      incoming[field] === undefined ? 0 : (incoming[key] ?? incoming.at)

    if (!previous && !next) {
      continue
    }

    let source = previous > next ? current : incoming

    if (field === 'following') {
      const action =
        (current.actionAt ?? 0) > (incoming.actionAt ?? 0) ? current : incoming

      if (
        action.actionAt !== undefined
        && Math.max(previous, next) - action.actionAt < ACTION_GRACE_MS
      ) {
        source = action
        result.actionAt = action.actionAt
      }
    }

    const time = source[key] ?? source.at

    if (time !== result.at) {
      result[key] = time
    }

    if (field === 'followers') {
      result.followers = source.followers
    } else {
      result[field] = source[field]
    }
  }

  return result
}
