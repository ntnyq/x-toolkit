import * as v from 'valibot'
import { readReplyParent } from '~/features/visibility/utils/profile'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { readAuthor, readField } from '~/utils/video/entities'
import { extractPostIdFromUrl } from '~/utils/video/identity'

/**
 * Character offsets in X note rich text tags.
 */
const OffsetSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(100000),
)

/**
 * Public fields accepted from the page bridge, independent of download previews.
 */
export const ReaderPostSchema = v.object({
  id: PostIdSchema,
  language: v.fallback(
    v.optional(v.pipe(v.string(), v.regex(/^[a-z]{2,3}(?:-[a-zA-Z]+)?$/))),
    undefined,
  ),
  authorId: v.optional(PostIdSchema),
  author: v.optional(AuthorSchema),
  name: v.optional(v.pipe(v.string(), v.maxLength(256))),
  avatar: v.fallback(
    v.optional(
      v.pipe(
        v.string(),
        v.maxLength(2048),
        v.regex(/^https:\/\/pbs\.twimg\.com\/profile_images\//),
      ),
    ),
    undefined,
  ),
  date: v.fallback(
    v.optional(
      v.pipe(
        v.string(),
        v.toDate(),
        v.transform(date => date.toISOString()),
      ),
    ),
    undefined,
  ),
  conversation: v.optional(PostIdSchema),
  parent: v.optional(PostIdSchema),
  parentAuthor: v.optional(PostIdSchema),
  thread: v.optional(PostIdSchema),
  quote: v.optional(PostIdSchema),
  quoteUrl: v.fallback(
    v.optional(
      v.pipe(v.string(), v.regex(/^https:\/\/t\.co\/[a-z0-9]{1,64}$/i)),
    ),
    undefined,
  ),
  text: v.pipe(v.string(), v.maxLength(100000)),
  note: v.boolean(),
  partial: v.boolean(),
  tags: v.fallback(
    v.pipe(
      v.array(
        v.object({
          from_index: OffsetSchema,
          to_index: OffsetSchema,
          richtext_types: v.array(v.picklist(['Bold', 'Italic'])),
        }),
      ),
      v.maxLength(500),
    ),
    [],
  ),
})
/**
 * Validated content retained only in the current page.
 */
export type ReaderPost = v.InferOutput<typeof ReaderPostSchema>

/**
 * Extract an original post, preferring long-form text over timeline summaries.
 * @param tweet - Public result from the shared response traversal.
 * @returns A normalized post when the payload is supported.
 */
export function readReaderPost(tweet: Record<string, unknown>) {
  const legacy = tweet['legacy']

  if (
    tweet['retweeted_status_result']
    || readField(legacy, 'retweeted_status_result')
    || readField(legacy, 'retweeted_status_id_str')
  ) {
    return
  }

  const user = readField(tweet, 'core', 'user_results', 'result')
  const note = readField(tweet, 'note_tweet', 'note_tweet_results', 'result')
  const body = readField(note, 'text')
  const full = typeof body === 'string' && !!body.trim()
  const ms = readField(tweet, 'details', 'created_at_ms')
  const quote =
    readField(tweet, 'quoted_tweet_results', 'result', 'rest_id')
    ?? readField(tweet, 'quoted_tweet_results', 'result', 'tweet', 'rest_id')
    ?? readField(legacy, 'quoted_status_id_str')
    ?? readField(tweet, 'quoted_status_result', 'result', 'rest_id')
    ?? undefined
  // Modern responses store the short URL separately from the quote permalink.
  const urls = tweet['url_entities']
  const entity =
    quote && Array.isArray(urls)
      ? urls.findLast(
          item =>
            extractPostIdFromUrl(readField(item, 'expanded_url')) === quote,
        )
      : undefined
  const parsed = v.safeParse(ReaderPostSchema, {
    language: readField(legacy, 'lang'),
    id: tweet['rest_id'] ?? readField(legacy, 'id_str'),
    authorId:
      readField(user, 'rest_id')
      ?? readField(legacy, 'user_id_str')
      ?? undefined,
    author: readAuthor(user),
    name:
      readField(user, 'core', 'name')
      ?? readField(user, 'legacy', 'name')
      ?? undefined,
    avatar:
      readField(user, 'avatar', 'image_url')
      ?? readField(user, 'legacy', 'profile_image_url_https'),
    date:
      typeof ms === 'number'
        ? new Date(ms).toUTCString()
        : readField(legacy, 'created_at'),
    parent: readReplyParent(tweet),
    parentAuthor:
      readField(tweet, 'reply_to_user_results', 'result', 'rest_id')
      ?? readField(legacy, 'in_reply_to_user_id_str')
      ?? undefined,
    conversation: readField(legacy, 'conversation_id_str') ?? undefined,
    thread:
      readField(legacy, 'self_thread', 'id_str')
      ?? readField(tweet, 'self_thread', 'id_str')
      ?? undefined,
    quote,
    quoteUrl:
      readField(entity, 'url')
      ?? readField(legacy, 'quoted_status_permalink', 'url'),
    note: full,
    partial: !full && !!(tweet['note_tweet'] || readField(legacy, 'truncated')),
    text: full
      ? body
      : readField(tweet, 'details', 'full_text')
        || readField(legacy, 'full_text')
        || readField(legacy, 'text')
        || '',
    tags: readField(note, 'richtext', 'richtext_tags'),
  })

  if (parsed.success) {
    return parsed.output
  }
}

/**
 * Merge later reply metadata independently of long-form text availability.
 * @param previous - Prior response or DOM fallback for the same post.
 * @param incoming - More recent capture.
 * @returns Updated identity and the most complete available body.
 */
export function mergeReaderPost(
  previous: ReaderPost,
  incoming: ReaderPost,
): ReaderPost {
  const merged = {
    ...previous,
    ...Object.fromEntries(
      Object.entries(incoming).filter(([, value]) => value !== undefined),
    ),
  }

  if (
    (previous.note && !incoming.note)
    || (!previous.partial && incoming.partial)
    || (previous.text && !incoming.text)
    || (!incoming.note
      && previous.text.length > incoming.text.length
      && !previous.partial)
  ) {
    return {
      ...merged,
      text: previous.text,
      note: previous.note,
      tags: previous.tags,
      partial: previous.partial,
    }
  }

  return merged
}

/**
 * Require an uninterrupted reply edge and matching stable identities.
 * @param parent - Loaded parent, if available.
 * @param child - Candidate reply.
 * @returns Whether the edge belongs to the author's chain.
 */
function isContinuation(
  parent: ReaderPost | undefined,
  child: ReaderPost,
): parent is ReaderPost {
  return (
    !!parent?.authorId
    && child.parent === parent.id
    && child.authorId === parent.authorId
    && (!child.parentAuthor || child.parentAuthor === parent.authorId)
    && (!parent.conversation
      || !child.conversation
      || parent.conversation === child.conversation)
    && (!parent.thread || !child.thread || parent.thread === child.thread)
  )
}

/**
 * Index direct continuations once per cache update for all timeline buttons.
 * @param posts - Captured posts keyed by ID.
 * @returns Ordered children, preferring explicit self-thread metadata.
 */
export function indexReplies(posts: Map<string, ReaderPost>) {
  const replies = new Map<string, ReaderPost[]>()

  for (const child of posts.values()) {
    const parent = child.parent ? posts.get(child.parent) : undefined

    if (isContinuation(parent, child) && parent.id !== child.id) {
      const children = replies.get(parent.id) ?? []

      children.push(child)
      replies.set(parent.id, children)
    }
  }

  for (const children of replies.values()) {
    children.sort(
      (a, b) =>
        Number(!!b.thread) - Number(!!a.thread)
        || a.id.length - b.id.length
        || a.id.localeCompare(b.id),
    )
  }

  return replies
}

/**
 * Keep the selected branch on the path and expose siblings separately.
 * @param selected - Entry point or manually selected branch.
 * @param posts - Page cache.
 * @param replies - Index of verified direct replies.
 * @returns Linear reading order and alternative branches at each fork.
 */
export function buildThread(
  selected: ReaderPost,
  posts: Map<string, ReaderPost>,
  replies = indexReplies(posts),
) {
  const path = [selected]
  const seen = new Set([selected.id])
  let current = selected

  while (current.parent && !seen.has(current.parent)) {
    const parent = posts.get(current.parent)

    if (!isContinuation(parent, current)) {
      break
    }

    path.push(parent)
    seen.add(parent.id)
    current = parent
  }

  path.reverse()
  current = selected

  while (true) {
    const next = replies.get(current.id)?.find(item => !seen.has(item.id))

    if (!next) {
      break
    }

    seen.add(next.id)
    path.push(next)
    current = next
  }

  return path.map(post => ({
    post,
    branches: replies.get(post.id)?.filter(item => !seen.has(item.id)) ?? [],
    quote: post.quote ? posts.get(post.quote) : undefined,
    missing:
      !!post.parent
      && !posts.has(post.parent)
      && !!post.authorId
      && post.parentAuthor === post.authorId,
  }))
}

/**
 * Split plain text into safe links and styled runs without interpreting HTML.
 * @param post - Normalized note or visible plain text.
 * @returns Text runs with optional link targets and emphasis.
 */
export function getReaderRuns(post: Pick<ReaderPost, 'text' | 'tags'>) {
  const chars = Array.from(post.text)
  const points = new Set([0, chars.length])

  for (const tag of post.tags) {
    points.add(tag.from_index)
    points.add(tag.to_index)
  }

  const boundaries = [...points].sort((a, b) => a - b)

  return boundaries.flatMap((start, index) => {
    const active = new Set(
      post.tags
        .filter(t => t.from_index <= start && t.to_index > start)
        .flatMap(t => t.richtext_types),
    )
    const text = chars.slice(start, boundaries[index + 1]).join('')

    return text
      .split(/(https?:\/\/[^\s<>"']+|@\w{1,30}|#[\p{L}\p{N}_]+)/gu)
      .filter(Boolean)
      .map(value => ({
        value,
        bold: active.has('Bold'),
        italic: active.has('Italic'),
        href: value.startsWith('@')
          ? `https://x.com/${value.slice(1)}`
          : value.startsWith('#')
            ? `https://x.com/hashtag/${encodeURIComponent(value.slice(1))}`
            : /^https?:\/\//.test(value)
              ? value
              : undefined,
      }))
  })
}
