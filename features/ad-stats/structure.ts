import * as v from 'valibot'
import { isRecord } from '~/utils/isRecord'
import { readField } from '~/utils/video/entities'

/**
 * Fixed buckets prevent arbitrary response keys and entry IDs from reaching storage.
 */
export const STRUCTURE_KEYS = [
  'homeResponses',
  'followingResponses',
  'searchResponses',
  'replyResponses',
  'missingInstructions',
  'emptyEntries',
  'postEntries',
  'moduleEntries',
  'cursorEntries',
  'otherEntries',
  'missingPostIds',
  'metadataFields',
  'promotionFields',
  'promotedIds',
  'unknownPromotion',
  'unknownSponsor',
  'unknownAd',
  'unknownEntries',
] as const

/**
 * Validate counters at both the page bridge and the background message boundary.
 */
export const StructureSchema = v.strictObject(
  v.entriesFromList(
    STRUCTURE_KEYS,
    v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
    ),
  ),
)

/**
 * Sparse totals for one timeline response, separate from hiding decisions.
 */
export type StructureCounts = v.InferOutput<typeof StructureSchema>

/**
 * @param counts - Per-response counters.
 * @param key - Known structural feature observed once.
 */
export function countStructure(
  counts: StructureCounts,
  key: (typeof STRUCTURE_KEYS)[number],
) {
  counts[key] = Math.min(65535, (counts[key] ?? 0) + 1)
}

/**
 * Split camel and snake case at word boundaries to exclude fields such as
 * address and payload. Never return the original key or inspect its value.
 * @param key - Candidate property or placement type.
 * @returns The corresponding family of potential promotion markers.
 */
function getCandidate(key: string) {
  const words = key
    .slice(0, 128)
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)

  if (words.some(word => /^promot(?:e|ed|ion|ional|ions)$/.test(word))) {
    return 'unknownPromotion'
  }

  if (words.some(word => /^sponsor(?:ed|ship|s)?$/.test(word))) {
    return 'unknownSponsor'
  }

  if (
    words.some(word => /^(?:ads?|advertis(?:er|ing|ement|ements))$/.test(word))
  ) {
    return 'unknownAd'
  }
}

/**
 * Count each placement and each directly owned field once, including empty
 * metadata. Nested media, quoted posts, authors and text are outside this scan.
 * @param counts - Per-response counters.
 * @param entry - An outer placement or module child.
 * @param wrapper - The content container of this placement.
 * @param item - Direct timeline item.
 * @param validId - Whether the parser found a usable outer post ID.
 */
export function inspectPlacement(
  counts: StructureCounts,
  entry: unknown,
  wrapper: unknown,
  item: unknown,
  validId: boolean,
) {
  const entryId = readField(entry, 'entryId')
  const type =
    readField(wrapper, 'entryType') ?? readField(wrapper, '__typename')
  const itemType = readField(item, 'itemType') ?? readField(item, '__typename')
  const promoted =
    typeof entryId === 'string' && /^promoted-tweet(?:-|$)/.test(entryId)

  if (promoted) {
    countStructure(counts, 'promotedIds')
  }

  if (
    [type, itemType, promoted ? undefined : entryId].some(
      value => typeof value === 'string' && getCandidate(value),
    )
  ) {
    countStructure(counts, 'unknownEntries')
  }

  if (
    validId
    || promoted
    || itemType === 'TimelineTweet'
    || readField(item, 'tweet_results') !== undefined
  ) {
    countStructure(counts, 'postEntries')

    if (!validId) {
      countStructure(counts, 'missingPostIds')
    }
  } else if (
    type === 'TimelineTimelineModule'
    || Array.isArray(readField(wrapper, 'items'))
  ) {
    countStructure(counts, 'moduleEntries')
  } else if (
    type === 'TimelineTimelineCursor'
    || itemType === 'TimelineTimelineCursor'
    || readField(item, 'cursorType') !== undefined
  ) {
    countStructure(counts, 'cursorEntries')
  } else {
    countStructure(counts, 'otherEntries')
  }

  for (const node of new Set([entry, wrapper, item])) {
    if (!isRecord(node)) {
      continue
    }

    for (const key of Object.keys(node)) {
      if (key === 'promotedMetadata' || key === 'promoted_metadata') {
        countStructure(counts, 'metadataFields')
      } else if (key === 'promotion') {
        countStructure(counts, 'promotionFields')
      } else {
        const bucket = getCandidate(key)

        if (bucket) {
          countStructure(counts, bucket)
        }
      }
    }
  }
}
