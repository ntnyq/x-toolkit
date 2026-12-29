import * as v from 'valibot'
import {
  readAccountFlags,
  readSample,
} from '~/features/visibility/utils/profile'
import {
  ArchivePostSchema,
  ArchiveProfileSchema,
} from '~/schemas/archive/model'
import { isRecord } from '~/utils/isRecord'
import { readAuthor, readField, readPostEntities } from '~/utils/video/entities'
import { isPostId, isXUrl } from '~/utils/video/identity'
import type { ArchivePost } from '~/schemas/archive/model'

/**
 * Top-level application routes that would otherwise match a profile handle.
 */
const reserved =
  /^(?:home|explore|search|notifications|messages|settings|compose|i|login|logout|signup|intent|share|privacy|tos|help|about|jobs|bookmarks|communities|lists|premium|account|download|hashtag|connect_people|chat|grok)$/i

/**
 * Recognizes profile, media and replies pages on supported X and Twitter hosts.
 *
 * @param url - Candidate page URL to validate and match.
 * @returns The lowercase account handle, or undefined for other routes.
 */
export function extractProfileHandleFromUrl(url: unknown) {
  if (!isXUrl(url)) {
    return
  }

  const { hostname, pathname } = new URL(url)
  const author = /^\/(\w{1,30})(?:\/(?:media|with_replies))?\/?$/i.exec(
    pathname,
  )?.[1]

  if (
    author
    && !reserved.test(author)
    && /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(hostname)
  ) {
    return author.toLowerCase()
  }
}

/**
 * Accepts both a direct post and a result wrapped in a tweet field.
 *
 * @param value - Raw post or wrapped result from the page response.
 */
function unwrap(value: unknown) {
  return readField(value, 'tweet') ?? value
}

/**
 * Normalizes a page or local archive post, taking repost media from the original.
 *
 * @param raw - Captured result or local tweet record.
 * @param fallback - Local archive owner for records missing author fields.
 * @param fallback.userId - Account ID of the archive owner.
 * @param fallback.author - Screen name of the archive owner.
 * @returns A validated post, or undefined when the source cannot be normalized.
 */
export function parseTweet(
  raw: unknown,
  fallback?: { userId: string; author: string },
): ArchivePost | undefined {
  const tweet = unwrap(raw)

  if (!isRecord(tweet)) {
    return
  }

  const legacy = isRecord(tweet['legacy']) ? tweet['legacy'] : tweet
  const user = readField(tweet, 'core', 'user_results', 'result')
  const original = unwrap(
    readField(legacy, 'retweeted_status_result', 'result')
      ?? readField(tweet, 'retweeted_status_result', 'result'),
  )
  const source = isRecord(original) ? original : tweet
  const metadata = isRecord(source['legacy']) ? source['legacy'] : source
  const { media, relatedBroadcastId } = readPostEntities(source, metadata)
  const note = readField(
    tweet,
    'note_tweet',
    'note_tweet_results',
    'result',
    'text',
  )
  const body =
    note
    ?? readField(tweet, 'details', 'full_text')
    ?? legacy['full_text']
    ?? legacy['text']
  const stamp = readField(tweet, 'details', 'created_at_ms')
  const replyId = legacy['in_reply_to_status_id_str'] ?? undefined
  const quoteId =
    legacy['quoted_status_id_str']
    ?? readField(tweet, 'quoted_status_result', 'result', 'rest_id')
  const originalId =
    readField(original, 'rest_id')
    ?? readField(original, 'legacy', 'id_str')
    ?? legacy['retweeted_status_id_str']
  const parsed = v.safeParse(ArchivePostSchema, {
    id: legacy['id_str'] ?? tweet['rest_id'] ?? legacy['id'],
    userId:
      readField(user, 'rest_id') ?? legacy['user_id_str'] ?? fallback?.userId,
    author: readAuthor(user) ?? fallback?.author,
    createdAt:
      typeof stamp === 'number' && Number.isFinite(new Date(stamp).getTime())
        ? new Date(stamp).toISOString()
        : typeof legacy['created_at'] === 'string'
            && Number.isFinite(Date.parse(legacy['created_at']))
          ? legacy['created_at']
          : undefined,
    kind:
      originalId
      || original
      || (fallback && typeof body === 'string' && /^RT @\w+:/.test(body))
        ? 'repost'
        : replyId
          ? 'reply'
          : quoteId || legacy['is_quote_status']
            ? 'quote'
            : 'original',
    originalId,
    originalAuthor: readAuthor(
      readField(original, 'core', 'user_results', 'result'),
    ),
    replyId,
    quoteId,
    media,
    broadcastId: relatedBroadcastId,
    // Mark text clipped to the 100,000-code-unit storage limit as a summary.
    text: typeof body === 'string' ? body.slice(0, 100000) : undefined,
    completeness:
      typeof body === 'string'
        ? body.length > 100000
          || (!note
            && (legacy['truncated']
              || tweet['note_tweet']
              || !legacy['full_text']))
          ? 'summary'
          : 'full'
        : 'none',
  })

  if (parsed.success) {
    return parsed.output
  }
}

// Visit only timeline entries, never quoted posts, sidebar suggestions or unrelated response trees.
/**
 * Extracts a matching profile and its own non-promoted timeline posts.
 *
 * @param payload - Captured response or embedded page data.
 * @param route - Lowercase account handle from the current profile URL.
 * @returns The matching account and posts, or undefined on an identity mismatch.
 */
export function extractProfileAndPosts(payload: unknown, route: string) {
  const user =
    readField(payload, 'data', 'user', 'result')
    ?? readField(payload, 'data', 'user_result_by_screen_name', 'result')
  const timeline =
    readField(user, 'profile_user_originals_timeline', 'timeline')
    ?? readField(user, 'profile_user_replies_timeline', 'timeline')
    ?? readField(user, 'timeline_response', 'timeline')
    ?? readField(user, 'timeline_v2', 'timeline')
    ?? readField(user, 'timeline', 'timeline')
    ?? readField(user, 'timeline')
  const instructions = readField(timeline, 'instructions')
  const posts: ArchivePost[] = []

  const observations = new Map<
    string,
    { author: unknown; sample: ReturnType<typeof readSample> }
  >()

  function take(content: unknown) {
    if (
      readField(content, 'promotedMetadata')
      || readField(content, 'promoted_metadata')
    ) {
      return
    }

    const item = readField(content, 'itemContent') ?? content

    if (
      readField(item, 'promotedMetadata')
      || readField(item, 'promoted_metadata')
    ) {
      return
    }

    const raw =
      readField(item, 'tweet_results', 'result')
      ?? readField(item, 'tweet_result', 'result')
    const post = parseTweet(raw)

    if (post && post.author.toLowerCase() === route) {
      posts.push(post)

      if (post.kind !== 'repost' && observations.size < 100) {
        observations.set(post.id, {
          author: readField(unwrap(raw), 'core', 'user_results', 'result'),
          sample: readSample(post.id, raw),
        })
      }
    }
  }

  if (Array.isArray(instructions)) {
    // Bound traversal to 100 instructions, 500 entries per instruction and 100 items per module.
    for (const instruction of instructions.slice(0, 100)) {
      const entries = readField(instruction, 'entries')

      for (const entry of (Array.isArray(entries)
        ? entries
        : [readField(instruction, 'entry')]
      ).slice(0, 500)) {
        const id = readField(entry, 'entryId') ?? readField(entry, 'entry_id')
        const content = readField(entry, 'content')

        if (
          typeof id !== 'string'
          || !/^(?:tweet-|profile-conversation-|profile-grid-|profile-media-|media-grid-)/.test(
            id,
          )
        ) {
          continue
        }

        take(content)
        const items = readField(content, 'items')

        if (Array.isArray(items)) {
          for (const item of items.slice(0, 100)) {
            take(readField(item, 'item'))
          }
        }
      }

      const more = readField(instruction, 'moduleItems')
      const moduleId = readField(instruction, 'moduleEntryId')

      if (
        Array.isArray(more)
        && typeof moduleId === 'string'
        && /^(?:profile-|media-grid-)/.test(moduleId)
      ) {
        for (const item of more.slice(0, 100)) {
          take(readField(item, 'item'))
        }
      }
    }
  }

  const id = readField(user, 'rest_id')
  const profile = v.safeParse(ArchiveProfileSchema, {
    author: readAuthor(user) ?? posts[0]?.author,
    userId: isPostId(id) ? id : posts[0]?.userId,
  })

  if (!profile.success || profile.output.author.toLowerCase() !== route) {
    return
  }

  const owned = posts.filter(post => post.userId === profile.output.userId)
  const results = owned
    .flatMap(post => observations.get(post.id) ?? [])
    .slice(0, 100)

  return {
    profile: profile.output,
    signals: {
      ...readAccountFlags(results[0]?.author),
      ...readAccountFlags(user),
      samples: results.map(result => result.sample),
    },
    posts: owned,
  }
}
