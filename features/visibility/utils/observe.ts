import { safeParse } from '@ntnyq/utils'
import { readAuthor, readField } from '~/utils/video/entities'
import { isPostId } from '~/utils/video/identity'
import { REPLY_SORTS } from '../constants/automatic'
import { MAX_RESULTS } from '../constants/checks'
import { readReplyParent } from './profile'
import type { Viewer } from '~/schemas/browsing-history/model'
import type { ReplySort } from '../constants/automatic'
import type { Check, ReplyIssue, ReplyPreview, Results } from './checks'

/**
 * Keep at most 120 Unicode code points plus an ellipsis. A code point can
 * occupy two UTF-16 units, hence the 241-unit limit at the message boundary.
 *
 * @param tweet - Direct reply, excluding any quoted post.
 * @returns A single line of visible text when available.
 */
function readReplyExcerpt(tweet: unknown) {
  const note = readField(
    tweet,
    'note_tweet',
    'note_tweet_results',
    'result',
    'text',
  )
  const raw =
    typeof note === 'string' && note.trim()
      ? note
      : (readField(tweet, 'details', 'full_text')
        ?? readField(tweet, 'legacy', 'full_text')
        ?? readField(tweet, 'legacy', 'text'))

  if (typeof raw !== 'string') {
    return
  }

  const text = raw.replace(/\s+/g, ' ').trim()
  const chars = Array.from(text.slice(0, 242))

  return chars.length > 120
    ? `${chars.slice(0, 120).join('')}…`
    : text || undefined
}

/**
 * Read only top-level search hits or direct replies to the selected parent.
 * Quoted posts, nested replies and recommendations cannot prove a match.
 *
 * @param payload - Existing GraphQL response.
 * @param check - Target fixed when the user opened this tab.
 * @returns Ordered IDs, pagination evidence and restrictions, or no usable timeline.
 */
export function readTimeline(payload: unknown, check: Check) {
  const isSearch = check.kind === 'search'
  const instructions = isSearch
    ? readField(
        payload,
        'data',
        'search_by_raw_query',
        'search_timeline',
        'timeline',
        'instructions',
      )
    : readField(
        payload,
        'data',
        'threaded_conversation_with_injections_v2',
        'instructions',
      )

  if (
    !Array.isArray(instructions)
    || !instructions.length
    || readField(payload, 'errors')
  ) {
    return
  }

  const ids = new Set<string>()
  const previews = new Map<string, Omit<ReplyPreview, 'source'>>()
  let hasReachedEnd = false
  let isValid = false
  let hasEntries = false
  const issues = new Set<ReplyIssue>()
  let hasNestedCursor = false
  let hasParent = false
  let next: string | undefined
  let branch: string | undefined
  let expected: number | undefined
  // Limit traversal independently of how many entries match the target.
  let remaining = 2000

  function take(content: unknown) {
    if (--remaining < 0) {
      issues.add('limit')

      return
    }

    const cursor =
      readField(content, 'cursorType') ?? readField(content, 'cursor_type')

    if (cursor === 'Bottom') {
      const value = readField(content, 'value')

      if (typeof value === 'string' && value) {
        next = value
      } else {
        issues.add('otherCursor')
      }

      return
    }

    const item = readField(content, 'itemContent') ?? content

    // Top is a navigation control. A separate expansion may supply a cursor
    // outside the bottom chain, so preserve that distinction for diagnostics.
    if (!isSearch && cursor) {
      if (cursor !== 'Top') {
        const value = readField(content, 'value')

        if (typeof value === 'string' && value) {
          branch = value
        }

        issues.add('otherCursor')
      }

      return
    }

    if (cursor && cursor !== 'Top') {
      issues.add('otherCursor')
    }

    if (
      readField(content, 'promoted_metadata')
      || readField(item, 'promoted_metadata')
      || readField(item, 'promotedMetadata')
      || readField(content, 'promotedMetadata')
    ) {
      return
    }

    const raw =
      readField(item, 'tweet_results', 'result')
      ?? readField(item, 'tweet_result', 'result')
    const tweet = readField(raw, 'tweet') ?? raw
    const id =
      readField(tweet, 'rest_id') ?? readField(tweet, 'legacy', 'id_str')

    if (!isPostId(id)) {
      if (
        raw
        || readField(item, 'itemType') === 'TimelineTimelineTweet'
        || readField(item, 'cursorType')
        || readField(item, 'cursor_type')
      ) {
        issues.add('unreadable')
      }

      return
    }

    if (isSearch) {
      const author = readAuthor(
        readField(tweet, 'core', 'user_results', 'result'),
      )

      if (typeof author === 'string' && author.toLowerCase() === check.target) {
        ids.add(id)
      } else if (!author) {
        issues.add('unreadable')
      }
    } else if (id === check.target) {
      hasParent = true
      const count =
        readField(tweet, 'counts', 'reply_count')
        ?? readField(tweet, 'legacy', 'reply_count')

      if (
        typeof count === 'number'
        && Number.isSafeInteger(count)
        && count >= 0
      ) {
        expected = count
      }

      if (
        readField(tweet, 'conversation_control')
        || readField(tweet, 'legacy', 'conversation_control')
        || readField(tweet, 'legacy', 'limited_actions')
        || readField(raw, 'limitedActionResults')
      ) {
        issues.add('restricted')
      }
    } else if (readReplyParent(tweet) === check.target) {
      ids.add(id)

      if (previews.size < MAX_RESULTS && !previews.has(id)) {
        const author = readAuthor(
          readField(tweet, 'core', 'user_results', 'result'),
        )

        previews.set(id, {
          id,
          author:
            typeof author === 'string' && /^\w{1,30}$/.test(author)
              ? author
              : undefined,
          excerpt: readReplyExcerpt(tweet),
        })
      }
    }
  }

  for (const instruction of instructions.slice(0, 100)) {
    const type =
      readField(instruction, 'type') ?? readField(instruction, '__typename')

    if (
      type === 'TimelineTerminateTimeline'
      && readField(instruction, 'direction') === 'Bottom'
    ) {
      hasReachedEnd = true
    }

    const entries = readField(instruction, 'entries')
    const moduleItems =
      readField(instruction, 'moduleItems')
      ?? readField(instruction, 'module_items')

    if (Array.isArray(entries) || readField(instruction, 'entry')) {
      hasEntries = true
    }

    if (Array.isArray(entries) || Array.isArray(moduleItems)) {
      isValid = true
    }

    const list = Array.isArray(entries)
      ? entries
      : [readField(instruction, 'entry')]

    if (list.length > 2000) {
      issues.add('limit')
    }

    for (const entry of list.slice(0, 2000)) {
      if (remaining < 0) {
        break
      }

      const content = readField(entry, 'content')
      const key = readField(entry, 'entryId') ?? readField(entry, 'entry_id')

      if (
        typeof key !== 'string'
        || !/^(?:tweet-|conversationthread-|cursor-|search-grid-|profile-conversation-)/.test(
          key,
        )
      ) {
        continue
      }

      take(content)
      const items = readField(content, 'items')

      if (Array.isArray(items)) {
        for (const row of items.slice(0, 2000)) {
          const item = readField(row, 'item')

          // A collapsed subthread can follow a direct reply. Keep its cursor
          // separate from pagination of the parent's direct replies.
          if (
            !isSearch
            && key.startsWith('conversationthread-')
            && (readField(item, 'itemContent', 'cursorType')
              ?? readField(item, 'itemContent', 'cursor_type')
              ?? readField(item, 'cursor_type')
              ?? readField(item, 'cursorType')) === 'ShowMore'
          ) {
            hasNestedCursor = true
            continue
          }

          take(item)
        }
      }

      if (Array.isArray(items) && items.length > 2000) {
        issues.add('limit')
      }
    }

    if (Array.isArray(moduleItems)) {
      issues.add('module')

      for (const row of moduleItems.slice(0, 2000)) {
        take(readField(row, 'item'))
      }
    }
  }

  // A standalone expansion containing only nested replies belongs to a
  // different cursor chain. Leave the last direct-reply page intact.
  if (
    !isSearch
    && !hasEntries
    && issues.has('module')
    && !ids.size
    && !hasParent
  ) {
    return
  }

  if (!isValid && !hasReachedEnd) {
    return
  }

  if (instructions.length > 100) {
    issues.add('limit')
  }

  return {
    ids: [...ids],
    previews,
    blocked: issues.size > 0,
    branch,
    issues,
    nestedCursor: hasNestedCursor,
    parent: hasParent,
    next,
    end: hasReachedEnd,
    expected,
  }
}

/**
 * Maintain independent cursor chains for each sort. Only an uninterrupted
 * chain may provide negative evidence. Never send raw cursors to the UI.
 *
 * @param initial - Empty observation for a user-opened tab.
 * @returns Handler for existing public X responses in this document.
 */
export function createCheckObserver(initial: Check) {
  const chains = new Map<
    string,
    {
      next?: string
      branch?: string
      source: ReplyPreview['source']
      nestedCursor: boolean
      issues: Set<ReplyIssue>
      expected?: number
      sequence: number
    }
  >()
  let check = { ...initial }
  let suggestionSequence = 0
  let lastSequence = 0

  return (
    url: URL | ReplySort,
    payload: unknown,
    sequence: number,
    viewer?: Viewer,
    expansionSequence?: number,
  ) => {
    if (check.viewer?.viewerId !== viewer?.viewerId) {
      if (sequence < lastSequence) {
        return
      }

      check = { ...initial, viewer }
      chains.clear()
    }

    lastSequence = Math.max(lastSequence, sequence)
    const isEmbedded = typeof url === 'string'
    const path = isEmbedded ? '' : url.pathname
    const query = isEmbedded ? new URLSearchParams() : url.searchParams

    if (check.kind === 'search' && /\/search\/typeahead\.json$/.test(path)) {
      const users = readField(payload, 'users')

      if (
        sequence < suggestionSequence
        || query.get('q')?.replace(/^@/, '').toLowerCase() !== check.target
        || !Array.isArray(users)
        || users.length > 100
        || readField(payload, 'errors')
      ) {
        return
      }

      const handles = users.map(
        user => readField(user, 'screen_name') ?? readAuthor(user),
      )

      if (
        handles.some(
          handle => typeof handle !== 'string' || !/^\w{1,30}$/.test(handle),
        )
      ) {
        return
      }

      suggestionSequence = sequence
      check.suggested = handles.some(
        handle => String(handle).toLowerCase() === check.target,
      )

      return check
    }

    if (
      !isEmbedded
      && !path.endsWith(
        check.kind === 'search' ? '/SearchTimeline' : '/TweetDetail',
      )
    ) {
      return
    }

    const parsed = isEmbedded
      ? {
          success: true,
          value: {
            focalTweetId: check.target,
            rankingMode: url === REPLY_SORTS.recency ? 'Recency' : 'Relevance',
          },
        }
      : safeParse(query.get('variables') ?? '')

    if (!parsed.success) {
      return
    }

    const variables = parsed.value
    const cursor = readField(variables, 'cursor')
    const mode = readField(variables, 'rankingMode') ?? undefined
    const sort =
      check.kind === 'search'
        ? 'latest'
        : mode === 'Recency'
          ? REPLY_SORTS.recency
          : REPLY_SORTS.relevance

    if (check.kind === 'search') {
      const raw = readField(variables, 'rawQuery')

      if (
        typeof raw !== 'string'
        || raw.toLowerCase() !== `from:${check.target}`
        || readField(variables, 'product') !== 'Latest'
      ) {
        return
      }
    } else if (
      readField(variables, 'focalTweetId') !== check.target
      || (mode !== undefined
        && (typeof mode !== 'string'
          || !['Relevance', 'Recency'].includes(mode)))
    ) {
      return
    }

    const prev = chains.get(sort)

    if (prev && sequence <= prev.sequence) {
      return
    }

    const page = readTimeline(payload, check)

    if (!page || (isEmbedded && (!page.parent || prev))) {
      return
    }

    const prior =
      check.kind === 'search'
        ? check.latest
        : sort === REPLY_SORTS.recency
          ? check.recency
          : check.relevance
    const isContinuation = typeof cursor === 'string' && cursor.length > 0
    const ids = [
      ...new Set([...(isContinuation ? (prior?.ids ?? []) : []), ...page.ids]),
    ]
    const expected =
      page.expected ?? (isContinuation ? prev?.expected : undefined)
    // A later terminal page cannot repair a skipped page or a previous restriction.
    const issues = page.issues

    // Only an explicit expansion followed by its matching cursor identifies
    // the probable spam section. Other branches may be ordinary subthreads.
    let source: ReplyPreview['source'] = 'mainList'

    if (isContinuation) {
      source = prev?.next === cursor ? prev.source : 'unknownSource'
      prev?.issues.forEach(issue => issues.add(issue))

      if (prev?.branch === cursor) {
        issues.add('branch')
        source =
          expansionSequence !== undefined
          && expansionSequence >= prev.sequence
          && expansionSequence < sequence
            ? 'spamSection'
            : 'unknownSource'
      } else if (!prev || prev.next !== cursor) {
        issues.add('gap')
      }
    } else if (check.kind === 'thread' && !page.parent) {
      issues.add('missingParent')
    }

    if (ids.length > MAX_RESULTS) {
      issues.add('limit')
    }

    const isBlocked = issues.size > 0
    // Deduplicate direct replies before comparing with the parent count.
    // A retained bottom cursor can lead to recommendations or more replies.
    const hasMatchingCount =
      !isBlocked && expected !== undefined && expected === ids.length
    const hasNestedCursor =
      page.nestedCursor || (isContinuation && !!prev?.nestedCursor)
    const result: Results = {
      ids: ids.slice(0, MAX_RESULTS),
      complete:
        !isBlocked
        && !hasNestedCursor
        && !page.next
        && (expected === undefined ? page.end : hasMatchingCount),
      ...(hasMatchingCount && (page.next || hasNestedCursor)
        ? { countMatched: true }
        : {}),
    }

    if (check.kind === 'thread') {
      // Repeated IDs keep their original position and first observed source.
      const previous = new Map(
        (isContinuation ? prior?.previews : undefined)?.map(item => [
          item.id,
          item,
        ]),
      )

      result.previews = result.ids.flatMap(id => {
        const saved = previous.get(id)
        const preview = page.previews.get(id)

        return saved ?? (preview ? { ...preview, source } : [])
      })
      check.updatedSort =
        sort === REPLY_SORTS.recency
          ? REPLY_SORTS.recency
          : REPLY_SORTS.relevance
      result.diagnostics = {
        expected,
        // X can terminate the timeline while retaining a bottom navigation cursor.
        pagination: page.end
          ? page.next
            ? 'endWithCursor'
            : 'end'
          : page.next
            ? 'more'
            : 'unknown',
        nested: hasNestedCursor,
        issues: [...issues],
      }
    }

    chains.set(sort, {
      issues,
      nestedCursor: hasNestedCursor,
      next: page.next,
      branch: page.branch,
      source,
      expected,
      sequence,
    })

    if (check.kind === 'search') {
      check.latest = result
    } else if (sort === REPLY_SORTS.recency) {
      check.recency = result
    } else {
      check.relevance = result
    }

    return check
  }
}
