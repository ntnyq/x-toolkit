import * as v from 'valibot'
import {
  CircleProfileSchema,
  MAX_CIRCLE_CLOCK_SKEW_MS,
} from '~/schemas/interaction-circle/model'
import { isRecord } from '~/utils/isRecord'
import { readAuthor, readField } from '~/utils/video/entities'
import { isPostId } from '~/utils/video/identity'
import type {
  CircleCapturePage,
  CircleSource,
} from '~/schemas/interaction-circle/model'

/**
 * Match only the operation used by the selected route.
 * @param path - Request pathname without variables.
 * @param source - Source assigned to this tab.
 * @returns Whether this response can contribute to the scan.
 */
export function matchesOperation(
  path: string,
  source: CircleSource | 'profile',
) {
  const operations = {
    profile: 'UserByScreenName',
    replies: 'UserRepliesTimeline',
    posts: 'UserOriginalsTimeline',
    reposts: 'UserRepostsTimeline',
    mentions: 'NotificationsTimeline',
    notifications: 'NotificationsTimeline',
  }

  return (
    /^\/(?:i\/api\/)?graphql\/[^/]+\/\w+$/.test(path)
    && path.endsWith(`/${operations[source]}`)
  )
}

/**
 * Read only the top-level account on a temporary profile page.
 * @param payload - Native profile response.
 * @returns Public identity and validated portrait when available.
 */
export function parseCircleProfile(payload: unknown) {
  const user =
    readField(payload, 'data', 'user', 'result')
    ?? readField(payload, 'data', 'user_result_by_screen_name', 'result')
  const result = v.safeParse(CircleProfileSchema, {
    userId: readField(user, 'rest_id'),
    handle: readAuthor(user),
    avatarUrl:
      readField(user, 'avatar', 'image_url')
      ?? readField(user, 'legacy', 'profile_image_url_https'),
  })

  return result.success ? result.output : undefined
}

/**
 * X can end a mentions timeline with a single cursor and unread-state
 * instructions instead of an explicit bottom termination.
 * @param instructions - Instructions from the current notification timeline.
 * @returns Whether the batch contains just one pagination cursor and metadata.
 */
function isMentionsCursorOnlyPage(instructions: unknown[]) {
  let hasCursor = false

  for (const instruction of instructions) {
    const type = readField(instruction, '__typename')

    if (
      type === 'TimelineClearEntriesUnreadState'
      || type === 'TimelineMarkEntriesUnreadGreaterThanSortIndex'
    ) {
      continue
    }

    const entries = readField(instruction, 'entries')

    if (
      hasCursor
      || type !== 'TimelineAddEntries'
      || !Array.isArray(entries)
      || entries.length !== 1
    ) {
      return false
    }

    const content = readField(entries[0], 'content')
    const direction =
      readField(content, 'cursor_type') ?? readField(content, 'cursorType')
    const value = readField(content, 'value')

    if (
      readField(content, '__typename') !== 'TimelineTimelineCursor'
      || !/^(?:top|bottom)$/i.test(String(direction))
      || typeof value !== 'string'
      || !value.length
      || value.length > 4096
    ) {
      return false
    }

    hasCursor = true
  }

  return hasCursor
}

/**
 * Extract action posts without descending into their embedded originals.
 * @param payload - Response from a matching timeline operation.
 * @param ownerId - Verified signed-in user.
 * @param source - Determines which side must have authored the post.
 * @param cursors - In-memory bottom tokens for this document only.
 * @returns A bounded set of public fields or undefined for an unknown timeline.
 */
export function parseCirclePage(
  payload: unknown,
  ownerId: string,
  source: CircleSource,
  cursors = new Set<string>(),
) {
  const incoming = source === 'mentions' || source === 'notifications'
  const root = incoming
    ? readField(payload, 'data', 'viewer_v2', 'user_results', 'result')
    : (readField(payload, 'data', 'user', 'result')
      ?? readField(payload, 'data', 'user_result_by_screen_name', 'result'))
  const id = readField(root, 'rest_id')

  if (id != null && id !== ownerId) {
    return
  }

  const keys = incoming
    ? ['notification_timeline']
    : [
        `profile_user_${source === 'posts' ? 'originals' : source}_timeline`,
        'timeline_response',
        'timeline_v2',
        'timeline',
      ]
  const instructions = keys
    .map(
      key =>
        readField(root, key, 'timeline', 'instructions')
        ?? readField(root, key, 'instructions'),
    )
    .find(Array.isArray)

  if (!instructions) {
    return
  }

  const isMentionsContinuation = source === 'mentions' && cursors.size > 0
  const page: CircleCapturePage = {
    posts: [],
    events: [],
    profiles: [],
    advanced: false,
    terminal: false,
    excluded: 0,
  }
  const profiles = new Map<string, CircleCapturePage['profiles'][number]>()

  function remember(
    userId: unknown,
    user: unknown,
    handle: unknown = readAuthor(user),
  ) {
    if (!isPostId(userId)) {
      return
    }

    const avatarUrl =
      readField(user, 'avatar', 'image_url')
      ?? readField(user, 'legacy', 'profile_image_url_https')
    const previous = profiles.get(userId)

    profiles.set(userId, {
      userId,
      handle:
        v.is(CircleProfileSchema.entries.handle, handle) && handle
          ? handle
          : previous?.handle,
      avatarUrl:
        v.is(CircleProfileSchema.entries.avatarUrl, avatarUrl) && avatarUrl
          ? avatarUrl
          : previous?.avatarUrl,
    })

    return userId
  }

  function author(post: unknown) {
    const user =
      readField(post, 'core', 'user_results', 'result')
      ?? readField(post, 'core', 'user_result', 'result')

    return remember(
      readField(user, 'rest_id') ?? readField(post, 'legacy', 'user_id_str'),
      user,
    )
  }

  function collect(raw: unknown) {
    const post = readField(raw, 'tweet') ?? raw
    const legacy = readField(post, 'legacy') ?? post
    const actor = author(post)
    const actionPostId =
      readField(post, 'rest_id') ?? readField(legacy, 'id_str')
    const time = Number(
      readField(post, 'details', 'created_at_ms')
        ?? Date.parse(String(readField(legacy, 'created_at'))),
    )

    if (
      !actor
      || !isPostId(actionPostId)
      || !Number.isSafeInteger(time)
      || time <= 0
      || time > Date.now() + MAX_CIRCLE_CLOCK_SKEW_MS
      || incoming === (actor === ownerId)
    ) {
      page.excluded++

      return
    }

    page.posts.push({ id: actionPostId, time })
    const targets = new Set<string>()
    const add = (
      target: unknown,
      kind: CircleCapturePage['events'][number]['kind'],
    ) => {
      if (
        !isPostId(target)
        || target === actor
        || (incoming && target !== ownerId)
        || targets.has(target)
      ) {
        return
      }

      targets.add(target)
      page.events.push({
        actionPostId,
        peerId: incoming ? actor : target,
        direction: incoming ? 'incoming' : 'outgoing',
        kind,
        occurredAtMs: time,
      })
    }
    const original = (key: string) => {
      const result =
        readField(legacy, key, 'result') ?? readField(post, key, 'result')

      return readField(result, 'tweet') ?? result
    }
    const repost = original('retweeted_status_result')

    // Reposts inherit the original text and mentions, but only the outer action counts.
    if (
      repost
      || readField(legacy, 'retweeted_status_id_str')
      || readField(legacy, 'retweeted_status_result')
      || readField(post, 'retweeted_status_result')
    ) {
      if (
        isPostId(readField(repost, 'rest_id'))
        && readField(repost, 'rest_id') !== actionPostId
      ) {
        add(author(repost), 'repost')
      }

      return
    }

    add(
      remember(
        readField(legacy, 'in_reply_to_user_id_str'),
        undefined,
        readField(legacy, 'in_reply_to_screen_name'),
      ),
      'reply',
    )
    add(author(original('quoted_status_result')), 'quote')
    const mentions = readField(legacy, 'entities', 'user_mentions')

    if (Array.isArray(mentions)) {
      for (const mention of mentions.slice(0, 100)) {
        add(
          remember(
            readField(mention, 'id_str'),
            undefined,
            readField(mention, 'screen_name'),
          ),
          'mention',
        )
      }
    }
  }

  // Limit traversal even for malformed modules. Skip aggregated notifications and promoted entries.
  let budget = 40000

  function visit(node: unknown, depth: number) {
    if (depth > 20 || --budget < 0) {
      return
    }

    if (Array.isArray(node)) {
      for (const item of node.slice(0, 500)) {
        visit(item, depth + 1)
      }

      return
    }

    if (!isRecord(node)) {
      return
    }

    const cursor = node['value']

    if (
      String(node['cursorType'] ?? node['cursor_type']).toLowerCase()
        === 'bottom'
      && typeof cursor === 'string'
      && cursor.length > 0
      && cursor.length <= 4096
      && !cursors.has(cursor)
    ) {
      cursors.add(cursor)
      page.advanced = true
    }

    const type = node['type'] ?? node['__typename']

    if (
      type === 'TimelineTerminateTimeline'
      && String(node['direction']).toLowerCase() === 'bottom'
    ) {
      page.terminal = true
    }

    if (
      type === 'TimelinePinEntry'
      || node['promotedMetadata']
      || node['promoted_metadata']
      || node['notification_icon']
      || type === 'TimelineNotification'
      || /^(?:who-to-follow|promoted|suggest|recommend)/i.test(
        String(node['entryId'] ?? node['entry_id']),
      )
    ) {
      return
    }

    const raw =
      readField(node, 'tweet_results', 'result')
      ?? readField(node, 'tweet_result', 'result')
      ?? (type === 'Tweet' || type === 'TweetWithVisibilityResults'
        ? node
        : undefined)

    if (raw) {
      collect(raw)

      return
    }

    for (const [key, value] of Object.entries(node)) {
      if (
        typeof value === 'object'
        && ![
          'quoted_status_result',
          'retweeted_status_result',
          'user_results',
          'legacy',
          'template',
        ].includes(key)
      ) {
        visit(value, depth + 1)
      }
    }
  }

  visit(instructions, 0)

  // A new bottom cursor can lead to more results even without visible posts.
  if (
    isMentionsContinuation
    && !page.advanced
    && isMentionsCursorOnlyPage(instructions)
  ) {
    page.terminal = true
  }

  const peers = new Set([ownerId, ...page.events.map(event => event.peerId)])

  page.profiles = [...profiles.values()].filter(profile =>
    peers.has(profile.userId),
  )

  return page
}
