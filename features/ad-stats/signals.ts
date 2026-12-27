import * as v from 'valibot'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { isRecord } from '~/utils/isRecord'
import { readField } from '~/utils/video/entities'
import { countStructure, inspectPlacement, StructureSchema } from './structure'
import type { readRequestFlags } from './diagnostics'

/**
 * Keep the source field for diagnostics without forwarding its contents.
 */
export const API_SOURCES = [
  'promotedMetadata',
  'promoted_metadata',
  'promotion',
  'entryId',
] as const

/**
 * Accept only a bounded list of public post IDs and known evidence codes.
 */
export const AdTimelineSchema = v.strictObject({
  channel: v.literal(MEDIA_CAPTURE_CHANNEL),
  type: v.literal('ad-timeline'),
  feed: v.picklist(['home', 'following', 'search', 'replies']),
  parsed: v.boolean(),
  structure: StructureSchema,
  items: v.pipe(
    v.array(
      v.strictObject({
        id: v.pipe(v.string(), v.regex(/^\d{1,25}$/)),
        source: v.nullable(v.picklist(API_SOURCES)),
      }),
    ),
    v.maxLength(500),
  ),
})

/**
 * Page-local identity data. Null evidence invalidates a prior paid placement.
 */
export type AdTimeline = v.InferOutput<typeof AdTimelineSchema>

/**
 * @param entry - The outer placement or a single conversation item.
 * @param content - Direct placement data, never a quote or a repost's author.
 * @returns Strongest explicit signal on this placement.
 */
function getSource(entry: unknown, content: unknown) {
  for (const key of API_SOURCES) {
    if (key === 'entryId') {
      continue
    }

    for (const node of [content, readField(entry, 'content'), entry]) {
      const value = readField(node, key)

      if (
        value === true
        || (isRecord(value) && Object.keys(value).length > 0)
      ) {
        return key
      }
    }
  }

  const id = readField(entry, 'entryId')

  return typeof id === 'string' && /^promoted-tweet(?:-|$)/.test(id)
    ? ('entryId' as const)
    : null
}

/**
 * Inspect only existing public timeline instruction arrays. Never descend into
 * quoted tweets, account recommendations, media or unrelated API responses.
 * @param path - Validated GraphQL operation path.
 * @param payload - Response already parsed by the media capture script.
 * @param flags - Optional boolean request states for this timeline.
 * @returns A bounded report or undefined outside supported timelines.
 */
export function readAdTimeline(
  path: string,
  payload: unknown,
  flags?: ReturnType<typeof readRequestFlags>,
): AdTimeline | undefined {
  const op = path.split('/').pop()
  const data = readField(payload, 'data')
  let feed: AdTimeline['feed']
  let instructions: unknown

  if (op === 'HomeTimeline' || op === 'HomeLatestTimeline') {
    feed = op === 'HomeTimeline' ? 'home' : 'following'
    instructions =
      readField(data, 'home', 'home_timeline_urt', 'instructions')
      ?? readField(data, 'home_timeline', 'home_timeline_urt', 'instructions')
  } else if (op === 'SearchTimeline') {
    feed = 'search'
    instructions = readField(
      data,
      'search_by_raw_query',
      'search_timeline',
      'timeline',
      'instructions',
    )
  } else if (op === 'TweetDetail') {
    feed = 'replies'
    instructions = readField(
      data,
      'threaded_conversation_with_injections_v2',
      'instructions',
    )
  } else {
    return
  }

  const report: AdTimeline = {
    channel: MEDIA_CAPTURE_CHANNEL,
    type: 'ad-timeline',
    feed,
    parsed: false,
    structure: { ...flags },

    items: [],
  }

  const { structure } = report

  countStructure(
    structure,
    (
      {
        home: 'homeResponses',
        following: 'followingResponses',
        search: 'searchResponses',
        replies: 'replyResponses',
      } as const
    )[feed],
  )

  if (!Array.isArray(instructions)) {
    countStructure(structure, 'missingInstructions')

    return report
  }

  /**
   * @param entry - A single top-level entry or module child.
   */
  function collect(entry: unknown) {
    const wrapper = readField(entry, 'content') ?? readField(entry, 'item')
    const item =
      readField(wrapper, 'itemContent')
      ?? readField(wrapper, 'content')
      ?? wrapper
    const result = readField(item, 'tweet_results', 'result')
    const tweet =
      readField(result, '__typename') === 'TweetWithVisibilityResults'
        ? readField(result, 'tweet')
        : result
    const id =
      readField(tweet, 'rest_id') ?? readField(tweet, 'legacy', 'id_str')

    const validId = typeof id === 'string' && /^\d{1,25}$/.test(id)

    inspectPlacement(structure, entry, wrapper, item, validId)

    if (validId && report.items.length < 500) {
      report.items.push({ id, source: getSource(entry, item) })
    }
  }

  for (const instruction of instructions) {
    const entries =
      readField(instruction, 'entries') ?? readField(instruction, 'moduleItems')
    const single = readField(instruction, 'entry')
    const list = Array.isArray(entries) ? entries : single ? [single] : []

    for (const entry of list) {
      collect(entry)
      const nested = readField(entry, 'content', 'items')

      if (Array.isArray(nested)) {
        for (const child of nested) {
          collect(child)
        }
      }
    }
  }

  if (
    !structure.postEntries
    && !structure.moduleEntries
    && !structure.cursorEntries
    && !structure.otherEntries
  ) {
    countStructure(structure, 'emptyEntries')
  }

  report.parsed = report.items.length > 0

  return report
}
