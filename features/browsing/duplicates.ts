import * as v from 'valibot'
import { PostIdSchema } from '~/schemas/shared/identity'
import { readAuthor, readField } from '~/utils/video/entities'

/**
 * Shared order for matching and localized settings.
 */
export const DUPLICATE_RULES = [
  'post',
  'repost',
  'video',
  'photo',
  'text',
] as const

/**
 * Timeline state stays in the tab unless the user selects a wider scope.
 */
export const DUPLICATE_SCOPES = [
  'timeline',
  'session',
  'day',
  'week',
  'month',
] as const

/**
 * Metadata from public timeline results. Exclude post bodies and media URLs.
 */
export const TimelineIdentitySchema = v.object({
  id: PostIdSchema,
  parent: v.optional(PostIdSchema),
  name: v.optional(v.pipe(v.string(), v.maxLength(256))),
  bio: v.optional(v.pipe(v.string(), v.maxLength(1024))),
  original: v.optional(PostIdSchema),
  author: v.optional(v.pipe(v.string(), v.regex(/^\w{1,30}$/))),
  quote: v.boolean(),
  media: v.optional(
    v.pipe(
      v.array(
        v.object({
          id: PostIdSchema,
          type: v.picklist(['photo', 'video', 'animated_gif']),
        }),
      ),
      v.nonEmpty(),
      v.maxLength(16),
    ),
  ),
})

/**
 * One validated post or repost, keyed by its own ID.
 */
export type TimelineIdentity = v.InferOutput<typeof TimelineIdentitySchema>

/**
 * Extract a complete media set only when every entity has a stable identity.
 * @param tweet - GraphQL result encountered by the shared media traversal.
 * @param detail - Include public reply metadata for detail pages.
 * @returns Public timeline metadata for supported posts.
 */
export function readTimelineIdentity(
  tweet: Record<string, unknown>,
  detail = false,
) {
  const legacy = tweet['legacy']
  const original =
    readField(legacy, 'retweeted_status_result', 'result')
    ?? readField(tweet, 'retweeted_status_result', 'result')
  const source = readField(original, 'tweet') ?? original
  const media = readField(legacy, 'extended_entities', 'media')
  const user = readField(tweet, 'core', 'user_results', 'result')
  const result = v.safeParse(TimelineIdentitySchema, {
    id: tweet['rest_id'] ?? readField(legacy, 'id_str'),
    author: readAuthor(user),
    ...(detail
      ? {
          parent: readField(legacy, 'in_reply_to_status_id_str') ?? undefined,
          name:
            readField(user, 'core', 'name')
            ?? readField(user, 'legacy', 'name')
            ?? undefined,
          bio: readField(user, 'legacy', 'description') ?? undefined,
        }
      : {}),
    original:
      readField(source, 'rest_id')
      ?? readField(source, 'legacy', 'id_str')
      ?? readField(legacy, 'retweeted_status_id_str'),
    quote: Boolean(
      readField(legacy, 'is_quote_status')
      || readField(legacy, 'quoted_status_id_str')
      || tweet['quoted_status_result'],
    ),
    media:
      Array.isArray(media) && media.length
        ? media.map(item => ({
            id: readField(item, 'id_str'),
            type: readField(item, 'type'),
          }))
        : undefined,
  })

  return result.success ? result.output : undefined
}

/**
 * Digest format accepted by the background for cross-timeline comparisons.
 */
const digest = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))

/**
 * Each row has a stable occurrence and up to one digest per enabled rule.
 */
export const FingerprintSchema = v.strictObject({
  owner: digest,
  repost: v.boolean(),
  keys: v.pipe(
    v.array(v.strictObject({ rule: v.picklist(DUPLICATE_RULES), key: digest })),
    v.nonEmpty(),
    v.maxLength(DUPLICATE_RULES.length),
  ),
})

/**
 * Comparison input with no post text, handles or navigation URLs.
 */
export type Fingerprint = v.InferOutput<typeof FingerprintSchema>

/**
 * Preserve the first occurrence and avoid registering hidden content as a new original.
 * @param seen - First occurrences for this account and scope.
 * @param row - Candidate in timeline order.
 * @returns The first applicable reason, or null for a visible row.
 */
export function matchDuplicate(
  seen: Map<string, Pick<Fingerprint, 'owner' | 'repost'>>,
  row: Fingerprint,
) {
  for (const { rule, key } of row.keys) {
    const first = seen.get(key)

    if (
      first
      && first.owner !== row.owner
      && (rule !== 'repost' || first.repost || row.repost)
    ) {
      return rule
    }
  }

  for (const { key } of row.keys) {
    if (!seen.has(key)) {
      seen.set(key, { owner: row.owner, repost: row.repost })
    }
  }

  return null
}
