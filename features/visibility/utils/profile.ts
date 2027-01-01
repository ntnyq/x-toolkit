import * as v from 'valibot'
import {
  AuthorSchema,
  PostIdSchema,
  UserIdSchema,
} from '~/schemas/shared/identity'
import { readField } from '~/utils/video/entities'
import { isPostId } from '~/utils/video/identity'

/**
 * A missing flag is distinct from an explicit negative response.
 */
const FlagSchema = v.optional(v.boolean())

/**
 * Validate both single page messages and bounded, multi-page automatic snapshots.
 * @param maxSamples - Maximum distinct posts allowed at this boundary.
 * @returns Account flags and post metadata without post contents.
 */
export function createSignalsSchema(maxSamples: number) {
  return v.object({
    protected: FlagSchema,
    sensitive: FlagSchema,
    warning: FlagSchema,
    graduated: FlagSchema,
    samples: v.pipe(
      v.array(
        v.object({
          id: PostIdSchema,
          parent: v.optional(PostIdSchema),
          sensitive: FlagSchema,
          age: FlagSchema,
        }),
      ),
      v.maxLength(maxSamples),
    ),
  })
}

/**
 * Keep ordinary capture messages and saved profile snapshots bounded to 100 posts.
 */
export const SignalsSchema = createSignalsSchema(100)

/**
 * Snapshot sent only to the extension's visibility page.
 */
export const SnapshotSchema = v.object({
  author: AuthorSchema,
  userId: UserIdSchema,
  signals: SignalsSchema,
})

/**
 * In-memory account and post observations for one profile.
 */
export type Signals = v.InferOutput<typeof SignalsSchema>

/**
 * Identify the ordered baseline used by local and API checks, ignoring display flags.
 *
 * @param samples - Profile posts and their direct parent IDs.
 * @returns A stable key that changes when the comparison targets change.
 */
export function getSampleKey(samples: Signals['samples']) {
  return JSON.stringify(samples.map(({ id, parent }) => [id, parent]))
}

/**
 * Read explicit booleans without coercing absent or malformed fields.
 *
 * @param value - Captured field.
 * @returns A known flag or undefined.
 */
function readFlag(value: unknown) {
  return typeof value === 'boolean' ? value : undefined
}

/**
 * Extract only account flags from a matched X user result.
 *
 * @param user - Profile result or author embedded in the timeline.
 * @returns Present flags for merging across separate responses.
 */
export function readAccountFlags(user: unknown) {
  const legacy = readField(user, 'legacy')
  const warning =
    readField(legacy, 'profile_interstitial_type')
    ?? readField(user, 'profile_interstitial_type')
  const flags = {
    protected: readFlag(
      readField(user, 'privacy', 'protected')
        ?? readField(legacy, 'protected')
        ?? readField(user, 'protected'),
    ),
    sensitive: readFlag(
      readField(legacy, 'possibly_sensitive')
        ?? readField(user, 'possibly_sensitive'),
    ),
    graduated: readFlag(
      readField(user, 'has_graduated_access')
        ?? readField(legacy, 'has_graduated_access'),
    ),
    warning:
      typeof warning === 'string'
        ? !['', 'none'].includes(warning.toLowerCase())
        : undefined,
  }

  return Object.fromEntries(
    Object.entries(flags).filter(([, flag]) => flag !== undefined),
  )
}

/**
 * Read the direct parent from Relay or legacy post data.
 *
 * @param tweet - Unwrapped post.
 * @returns Valid parent ID, excluding conversation and quote IDs.
 */
export function readReplyParent(tweet: unknown) {
  const parent =
    readField(tweet, 'reply_to_results', 'rest_id')
    ?? readField(tweet, 'legacy', 'in_reply_to_status_id_str')
    ?? readField(tweet, 'in_reply_to_status_id_str')

  return isPostId(parent) ? parent : undefined
}

/**
 * Preserve age gates attached to a visibility wrapper outside the tweet.
 *
 * @param id - Validated post ID.
 * @param raw - Original result before unwrapping.
 * @returns Flags for one authored post.
 */
export function readSample(id: string, raw: unknown) {
  const tweet = readField(raw, 'tweet') ?? raw
  const reason = readField(raw, 'tweetInterstitial', 'reason', '__typename')

  return {
    id,
    parent: readReplyParent(tweet),
    sensitive: readFlag(
      readField(tweet, 'legacy', 'possibly_sensitive')
        ?? readField(tweet, 'possibly_sensitive'),
    ),
    age:
      typeof reason === 'string'
      && /age(?:based|restricted|gated|verification)|underage/i.test(reason)
        ? true
        : readFlag(readField(tweet, 'age_restricted')),
  }
}

/**
 * Keep a bounded, deduplicated sample across profile tabs and pagination.
 *
 * @param current - Already observed signals for this user.
 * @param incoming - Validated response for the same user.
 * @param maxSamples - Accumulation limit for this document, normally 100.
 * @returns Combined flags and the first distinct authored posts within the limit.
 */
export function mergeSignals(
  current: Signals,
  incoming: Signals,
  maxSamples = 100,
): Signals {
  const samples = new Map(current.samples.map(sample => [sample.id, sample]))

  for (const sample of incoming.samples) {
    const previous = samples.get(sample.id)

    if (previous || samples.size < maxSamples) {
      samples.set(sample.id, {
        id: sample.id,
        parent: sample.parent ?? previous?.parent,
        sensitive: sample.sensitive ?? previous?.sensitive,
        age: sample.age ?? previous?.age,
      })
    }
  }

  return {
    ...current,
    ...incoming,
    samples: [...samples.values()],
  }
}

/**
 * Share the same five parent conversations across all three modes.
 *
 * @param samples - Validated profile posts in capture order.
 * @returns Unique parent IDs in first-seen order.
 */
export function getParents(samples: Signals['samples']) {
  return [
    ...new Set(samples.flatMap(item => (item.parent ? [item.parent] : []))),
  ].slice(0, 5)
}
