import * as v from 'valibot'
import { ArchivePostSchema } from '~/schemas/archive/model'
import { normalizeMediaItem } from '~/utils/video/media'
import { digest } from '../archiveFilter'
import type { ArchivePost, Task } from '~/schemas/archive/model'

export const apiPermission = { origins: ['https://api.x.com/*'] }
const first = Date.UTC(2006, 2, 21)
const year = 365 * 86400000
const tweet = v.object({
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
const ResponseSchema = v.object({
  data: v.optional(v.pipe(v.array(tweet), v.maxLength(100))),
  includes: v.optional(
    v.object({
      tweets: v.optional(v.array(tweet)),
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

export function apiUrl(task: Task) {
  const search = task.source === 'search'
  const { before, after, cursor } = task.checkpoint
  const url = new URL(
    search
      ? 'https://api.x.com/2/tweets/search/all'
      : `https://api.x.com/2/users/${task.profile.userId}/tweets`,
  )
  const from = search ? Math.max(first, after, before - year) : after

  url.search = new URLSearchParams({
    max_results: '100',
    'tweet.fields':
      'author_id,created_at,attachments,referenced_tweets,note_tweet',
    expansions:
      'attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id',
    'media.fields': 'media_key,type,url,preview_image_url,variants',
    end_time: new Date(before).toISOString(),
    ...(from ? { start_time: new Date(from).toISOString() } : {}),
    ...(search ? { query: `from:${task.profile.author}` } : {}),
    ...(cursor ? { [search ? 'next_token' : 'pagination_token']: cursor } : {}),
  }).toString()

  return url
}
export function parseApiPage(task: Task, value: unknown) {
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

export async function advance(task: Task, next?: string) {
  const cp = task.checkpoint

  if (next) {
    const hash = await digest(next)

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
    && cp.before - year > Math.max(cp.after, first)
  ) {
    cp.before -= year

    return 'running'
  }

  return task.source === 'timeline' && cp.position >= 3200 ? 'limit' : 'end'
}

export async function fetchPage(
  task: Task,
  access: string,
  signal: AbortSignal,
) {
  const response = await fetch(apiUrl(task), {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${access}` },
    signal,
  })

  if (response.status === 429) {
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
