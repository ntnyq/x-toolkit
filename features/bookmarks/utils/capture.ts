import * as v from 'valibot'
import { parseTweet } from '~/features/archive/utils/sources/pageCapture'
import { PageSchema } from '~/schemas/bookmarks/model'
import { readField } from '~/utils/video/entities'
import { isPostId } from '~/utils/video/identity'
import type { Observation, Page } from '~/schemas/bookmarks/model'

/**
 * Extract author and expanded link hosts without saving entities or link parameters.
 */
function readPost(raw: unknown): Observation | undefined {
  const post = parseTweet(raw)

  if (!post) {
    return
  }

  const tweet = readField(raw, 'tweet') ?? raw
  const user = readField(tweet, 'core', 'user_results', 'result')
  const name =
    readField(user, 'core', 'name') ?? readField(user, 'legacy', 'name')
  const domains = new Set<string>()

  for (const list of [
    readField(tweet, 'legacy', 'entities', 'urls'),
    readField(
      tweet,
      'note_tweet',
      'note_tweet_results',
      'result',
      'entity_set',
      'urls',
    ),
  ]) {
    if (!Array.isArray(list)) {
      continue
    }

    for (const item of list.slice(0, 100)) {
      const url = readField(item, 'expanded_url')

      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        continue
      }

      try {
        const host = new URL(url).hostname

        if (/^[\w.-]{1,253}$/.test(host)) {
          domains.add(host)
        }
      } catch {
        /* Ignore malformed optional links. */
      }
    }
  }

  const isEmpty = post.text === '' && post.media.length > 0

  return {
    ...post,
    name: typeof name === 'string' ? name.slice(0, 256) : undefined,
    domains: [...domains].slice(0, 100),
    empty: isEmpty,
  }
}

/**
 * Read direct bookmark entries only. A missing bottom cursor alone is not an end signal.
 */
export function parseBookmarkPage(
  url: URL,
  payload: unknown,
): Page | undefined {
  if (!/\/graphql\/[^/]+\/Bookmarks$/.test(url.pathname)) {
    return
  }

  let variables: unknown

  try {
    variables = JSON.parse(url.searchParams.get('variables') ?? '')
  } catch {
    return
  }

  return parseBookmarkTimeline(payload, variables)
}

/**
 * Embedded initial results have no continuation variables.
 * @param payload - The top-level GraphQL result for this document.
 * @param variables - Pagination metadata for a network response.
 */
export function parseBookmarkTimeline(
  payload: unknown,
  variables: unknown = {},
): Page | undefined {
  const errors = readField(payload, 'errors')

  if (
    !variables
    || typeof variables !== 'object'
    || Array.isArray(variables)
    || (errors !== undefined && (!Array.isArray(errors) || errors.length))
  ) {
    return
  }

  const root =
    readField(payload, 'data', 'bookmark_timeline_v2')
    ?? readField(payload, 'data', 'bookmark_timeline')
  const instructions =
    readField(root, 'timeline', 'instructions')
    ?? readField(root, 'instructions')

  if (!Array.isArray(instructions) || instructions.length > 100) {
    return
  }

  const cursor = readField(variables, 'cursor')
  const posts: Observation[] = []
  const unavailable: string[] = []
  let hasReachedEnd = false
  let skipped = 0
  let next: unknown

  for (const instruction of instructions) {
    if (
      readField(instruction, 'type') === 'TimelineTerminateTimeline'
      && readField(instruction, 'direction') === 'Bottom'
    ) {
      hasReachedEnd = true
    }

    const entries = readField(instruction, 'entries') ?? [
      readField(instruction, 'entry'),
    ]

    if (!Array.isArray(entries) || entries.length > 500) {
      return
    }

    // X returns just the two cursors after the final post, echoing the request
    // cursor at the bottom. A repeated cursor alongside any row is still a gap.
    if (
      typeof cursor === 'string'
      && instructions.length === 1
      && readField(instruction, 'type') === 'TimelineAddEntries'
      && entries.length === 2
      && entries.every(
        entry =>
          readField(entry, 'content', 'entryType') === 'TimelineTimelineCursor',
      )
      && readField(entries[0], 'content', 'cursorType') === 'Top'
      && readField(entries[1], 'content', 'cursorType') === 'Bottom'
      && readField(entries[1], 'content', 'value') === cursor
    ) {
      hasReachedEnd = true
      continue
    }

    for (const entry of entries) {
      const content = readField(entry, 'content')

      if (readField(content, 'cursorType') === 'Bottom') {
        if (next !== undefined) {
          return
        }

        next = readField(content, 'value')

        if (!next) {
          return
        }

        continue
      }

      const key = readField(entry, 'entryId')

      if (typeof key !== 'string' || !/^tweet-\d{1,25}$/.test(key)) {
        continue
      }

      const item = readField(content, 'itemContent')

      if (
        [content, item].some(
          value =>
            readField(value, 'promotedMetadata')
            || readField(value, 'promoted_metadata'),
        )
      ) {
        continue
      }

      const raw =
        readField(item, 'tweet_results', 'result')
        ?? readField(item, 'tweet_result', 'result')
      const post = readPost(raw)

      if (post && key === `tweet-${post.id}`) {
        posts.push(post)
      } else {
        const id = key.slice(6)
        const type = readField(raw, '__typename')

        if (
          isPostId(id)
          && (type === 'TweetTombstone' || type === 'TweetUnavailable')
          && (!readField(raw, 'rest_id') || readField(raw, 'rest_id') === id)
        ) {
          unavailable.push(id)
        }

        skipped++
      }
    }
  }

  // Empty initial instructions still need the native empty state before completion.
  if (
    !posts.length
    && !skipped
    && !next
    && !hasReachedEnd
    && (cursor !== undefined || instructions.length)
  ) {
    return
  }

  const result = v.safeParse(PageSchema, {
    cursor,
    next,
    posts,
    unavailable,
    end: hasReachedEnd,
    skipped,
  })

  if (result.success) {
    return result.output
  }
}

/**
 * Reject skipped continuations and cycles before committing their contents.
 */
export function createPageTracker() {
  const pages = new Map<string, string | undefined>()
  let expected: string | undefined

  return (page: Page) => {
    const key = page.cursor ?? ''

    if (pages.has(key)) {
      return pages.get(key) === page.next ? 'duplicate' : 'gap'
    }

    if (
      page.cursor !== expected
      || (page.next && (page.next === key || pages.has(page.next)))
    ) {
      return 'gap'
    }

    pages.set(key, page.next)
    expected = page.next

    return page.end ? 'end' : page.next ? 'continue' : 'partial'
  }
}
