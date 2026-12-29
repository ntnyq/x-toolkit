import * as v from 'valibot'
import { PostIdSchema } from '~/schemas/shared/identity'
import { getParents, SnapshotSchema } from './profile'
import type { Snapshot } from '../types'

/**
 * Match the archive API's printable token bounds. No browser session is read.
 */
export const TokenSchema = v.pipe(
  v.string(),
  v.regex(/^[\u{21}-\u{7E}]{10,4096}$/u),
)

/**
 * One bounded page, without expansions, text, or credentials in the result.
 */
const PageSchema = v.object({
  data: v.optional(
    v.pipe(
      v.array(
        v.object({
          id: PostIdSchema,
          author_id: PostIdSchema,
          referenced_tweets: v.optional(
            v.array(v.object({ type: v.string(), id: PostIdSchema })),
          ),
        }),
      ),
      v.maxLength(20),
    ),
    [],
  ),
  meta: v.object({
    result_count: v.pipe(
      v.number(),
      v.integer(),
      v.minValue(0),
      v.maxValue(20),
    ),
    next_token: v.optional(v.string()),
  }),
  errors: v.optional(v.pipe(v.array(v.unknown()), v.maxLength(0))),
})

/**
 * Display only confirmed matches. Older samples and unrequested pages are inconclusive.
 *
 * @param snapshot - Profile whose handle and stable user ID must both match.
 * @param access - Explicitly supplied X developer token, used for this run only.
 * @param signal - Cancel when the panel closes or the time limit expires.
 * @returns Search and optional direct reply results, with separate error states.
 */
export async function queryVisibility(
  snapshot: Snapshot,
  access: string,
  signal: AbortSignal,
) {
  const profile = v.parse(SnapshotSchema, snapshot)

  if (profile.signals.protected || !v.is(TokenSchema, access)) {
    throw new Error('Invalid visibility request')
  }

  const samples = profile.signals.samples
  const parents = getParents(samples)
  const queries = [`from:${profile.author} -is:retweet`]

  if (parents.length) {
    queries.push(
      `from:${profile.author} (${parents
        .map(id => `in_reply_to_tweet_id:${id}`)
        .join(' OR ')})`,
    )
  }

  const results = []

  for (const [index, query] of queries.entries()) {
    const isReplySearch = index === 1
    const url = new URL('https://api.x.com/2/tweets/search/recent')

    url.search = new URLSearchParams({
      query,
      max_results: '20',
      'tweet.fields': 'author_id,referenced_tweets',
    }).toString()

    try {
      signal.throwIfAborted()
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${access}` },
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal,
      })

      if (!response.ok) {
        const error =
          response.status === 429
            ? 'hybrid.rate'
            : response.status === 402
              ? 'archive.budget'
              : [401, 403].includes(response.status)
                ? 'archive.auth'
                : 'hybrid.error'

        results.push({ replies: isReplySearch, error } as const)
        break
      }

      const { data, meta } = v.parse(PageSchema, await response.json())

      if (
        meta.result_count !== data.length
        || data.some(post => post.author_id !== profile.userId)
      ) {
        throw new Error('Unexpected result')
      }

      const hits = data.filter(post =>
        samples.some(
          sample =>
            sample.id === post.id
            && (!isReplySearch
              || (sample.parent
                && parents.includes(sample.parent)
                && post.referenced_tweets?.some(
                  ref => ref.type === 'replied_to' && ref.id === sample.parent,
                ))),
        ),
      )

      results.push({
        replies: isReplySearch,
        count: data.length,
        hits: hits.map(post => post.id),
        more: !!meta.next_token,
      })
    } catch {
      results.push({ replies: isReplySearch, error: 'hybrid.error' } as const)
      break
    }
  }

  return results
}
