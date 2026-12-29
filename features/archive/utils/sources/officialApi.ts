import * as v from 'valibot'
import { ArchivePostSchema } from '~/schemas/archive/model'
import { sha256Hex } from '~/utils/sha256Hex'
import { normalizeMediaItem } from '~/utils/video/media'
import type { ArchivePost, ArchiveTask } from '~/schemas/archive/model'

/**
 * Earliest search boundary in epoch milliseconds, 2006-03-21 UTC.
 */
const EARLIEST_SEARCH_TIME_MS = Date.UTC(2006, 2, 21)
/**
 * Fixed 365-day search window in milliseconds.
 */
const SEARCH_WINDOW_MS = 365 * 86_400_000
/**
 * Post fields used for attribution, references, text and media lookup.
 */
const TweetSchema = v.object({
  id: v.string(),
  author_id: v.string(),
  created_at: v.optional(v.string()),
  text: v.optional(v.string()),
  note_tweet: v.optional(v.object({ text: v.string() })),
  referenced_tweets: v.optional(
    v.array(v.object({ type: v.string(), id: v.string() })),
  ),
  attachments: v.optional(
    v.object({ media_keys: v.optional(v.array(v.string())) }),
  ),
})
/**
 * Bounded primary results with optional expansions and pagination metadata.
 */
const ResponseSchema = v.object({
  data: v.optional(v.pipe(v.array(TweetSchema), v.maxLength(100))),
  includes: v.optional(
    v.object({
      tweets: v.optional(v.array(TweetSchema)),
      users: v.optional(
        v.array(v.object({ id: v.string(), username: v.string() })),
      ),
      media: v.optional(
        v.array(
          v.object({
            media_key: v.string(),
            type: v.string(),
            url: v.optional(v.string()),
            preview_image_url: v.optional(v.string()),
            variants: v.optional(v.array(v.unknown())),
          }),
        ),
      ),
    }),
  ),
  meta: v.object({
    result_count: v.pipe(v.number(), v.integer(), v.minValue(0)),
    next_token: v.optional(v.pipe(v.string(), v.nonEmpty(), v.maxLength(4096))),
  }),
})

/**
 * Builds the timeline or search URL for the current checkpoint.
 *
 * @param task - Archive task supplying the account, source and pagination checkpoint.
 * @returns A request URL with the source-specific cursor and time bounds.
 */
export function buildApiUrl(task: ArchiveTask) {
  const isSearch = task.source === 'search'
  const { before, after, cursor } = task.checkpoint
  const url = new URL(
    isSearch
      ? 'https://api.x.com/2/tweets/search/all'
      : `https://api.x.com/2/users/${task.profile.userId}/tweets`,
  )
  const from = isSearch
    ? Math.max(EARLIEST_SEARCH_TIME_MS, after, before - SEARCH_WINDOW_MS)
    : after

  url.search = new URLSearchParams({
    max_results: '100',
    'tweet.fields':
      'author_id,created_at,attachments,referenced_tweets,note_tweet',
    expansions:
      'attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id',
    'media.fields': 'media_key,type,url,preview_image_url,variants',
    end_time: new Date(before).toISOString(),
    ...(from ? { start_time: new Date(from).toISOString() } : {}),
    ...(isSearch ? { query: `from:${task.profile.author}` } : {}),
    ...(cursor
      ? { [isSearch ? 'next_token' : 'pagination_token']: cursor }
      : {}),
  }).toString()

  return url
}
/**
 * Validates result counts and joins expanded media and repost references.
 *
 * @param task - Identifies the account whose posts may be included.
 * @param value - Untrusted JSON response from a timeline or search request.
 * @returns Normalized posts and the optional next cursor, even for an empty page.
 */
export function parseApiPage(task: ArchiveTask, value: unknown) {
  const { data, includes, meta } = v.parse(ResponseSchema, value)

  if (meta.result_count !== (data?.length ?? 0)) {
    throw new Error('invalid')
  }

  const posts: ArchivePost[] = []

  for (const item of data ?? []) {
    if (item.author_id !== task.profile.userId) {
      continue
    }

    const reference = (type: string) =>
      item.referenced_tweets?.find(row => row.type === type)?.id
    const originalId = reference('retweeted')
    const quoteId = reference('quoted')
    const replyId = reference('replied_to')
    const original = includes?.tweets?.find(post => post.id === originalId)
    const media = ((original ?? item).attachments?.media_keys ?? []).map(
      (key, index) => {
        const entry = includes?.media?.find(row => row.media_key === key)

        return (
          normalizeMediaItem(
            {
              id: key,
              kind: entry?.type,
              imageUrl: entry?.url ?? entry?.preview_image_url,
              variants: entry?.variants,
            },
            index + 1,
          ) ?? {
            id: key,
            kind: entry?.type,
            unavailableReason: 'sourceUnavailable',
            variants: [],
            hasHls: false,
          }
        )
      },
    )

    posts.push(
      v.parse(ArchivePostSchema, {
        ...task.profile,
        id: item.id,
        createdAt: item.created_at,
        originalId,
        quoteId,
        replyId,
        originalAuthor: includes?.users?.find(
          user => user.id === original?.author_id,
        )?.username,
        kind: originalId
          ? 'repost'
          : replyId
            ? 'reply'
            : quoteId
              ? 'quote'
              : 'original',
        media,
        text: item.note_tweet?.text ?? item.text,
        completeness: item.note_tweet
          ? 'full'
          : item.text
            ? item.text.endsWith('…')
              ? 'summary'
              : 'full'
            : 'none',
      }),
    )
  }

  return {
    posts,
    next: meta.next_token,
  }
}

/**
 * Advances the checkpoint in place through cursors and older search windows.
 *
 * @param task - Scan whose current window and cursor history are updated.
 * @param next - Next page token, omitted when the current window is exhausted.
 * @returns Whether to continue, pause for a repeated cursor or finish the scan.
 */
export async function advanceCheckpoint(task: ArchiveTask, next?: string) {
  const cp = task.checkpoint

  if (next) {
    const hash = await sha256Hex(next)

    if (cp.seen.includes(hash) || next === cp.cursor) {
      return 'cursor'
    }

    cp.seen.push(hash)
    cp.cursor = next

    return 'running'
  }

  delete cp.cursor
  cp.seen = []
  cp.windows++

  if (
    task.source === 'search'
    && cp.before - SEARCH_WINDOW_MS
      > Math.max(cp.after, EARLIEST_SEARCH_TIME_MS)
  ) {
    cp.before -= SEARCH_WINDOW_MS

    return 'running'
  }

  return 'end'
}

/**
 * Fetches one API page for the current scan window.
 *
 * @param task - Supplies the endpoint, account and pagination checkpoint.
 * @param access - User-provided authorization for this request.
 * @param signal - Cancels the request on timeout or when the scan stops.
 * @returns Parsed posts or a pause reason with an optional retry time in epoch milliseconds.
 */
export async function fetchApiPage(
  task: ArchiveTask,
  access: string,
  signal: AbortSignal,
) {
  const response = await fetch(buildApiUrl(task), {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${access}` },
    signal,
  })

  if (response.status === 429) {
    // Convert epoch seconds to milliseconds and fall back to a 15-minute delay.
    const reset = Number(response.headers.get('x-rate-limit-reset')) * 1000

    return {
      reason: 'rate',
      retryAt:
        Number.isSafeInteger(reset) && reset > Date.now()
          ? reset
          : Date.now() + 900000,
    } as const
  }

  if (response.status === 401 || response.status === 403) {
    return {
      reason: 'auth',
    } as const
  }

  if (response.status === 402) {
    return {
      reason: 'budget',
    } as const
  }

  if (response.status === 400) {
    return {
      reason: task.checkpoint.cursor ? 'cursor' : 'invalid',
    } as const
  }

  if (!response.ok) {
    throw new Error('network')
  }

  return parseApiPage(task, await response.json())
}
