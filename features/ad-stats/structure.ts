import * as v from 'valibot'
import { isRecord } from '~/utils/isRecord'
import { readField } from '~/utils/video/entities'
import {
  addType,
  isTypeName,
  REQUEST_KEYS,
  TypeCountsSchema,
} from './diagnostics'
import { addField, describeField, FieldsSchema } from './fields'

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
  'userEntries',
  'quickEligibility',
  'missingPostIds',
  'metadataFields',
  'promotionFields',
  'promotedIds',
  'unknownPromotion',
  'unknownSponsor',
  'unknownAd',
  'unknownEntries',
  'nestedPromotion',
  'nestedSponsor',
  'nestedAd',
  ...REQUEST_KEYS,
] as const

/**
 * Validate counters at both the page bridge and the background message boundary.
 */
export const StructureSchema = v.strictObject({
  types: v.optional(TypeCountsSchema),
  fields: v.optional(FieldsSchema),
  ...v.entriesFromList(
    STRUCTURE_KEYS,
    v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
    ),
  ),
})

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
  } else if (itemType === 'TimelineUser' || type === 'TimelineUser') {
    countStructure(counts, 'userEntries')
  } else {
    countStructure(counts, 'otherEntries')
    const label = [itemType, readField(item, '__typename'), type].find(
      (value): value is string =>
        typeof value === 'string' && isTypeName(value),
    )

    addType((counts.types ??= []), label ?? 'Other')
  }

  const roots = new Set([entry, wrapper, item])

  inspectNested(
    counts,
    new Map([
      [entry, 'entry'],
      [wrapper, 'container'],
      [item, 'item'],
    ]),
  )

  for (const node of roots) {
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

/**
 * Skip unrelated entities and module children, which are separate placements.
 */
const SKIP_NESTED = new Set([
  'items',
  'moduleItems',
  'user_results',
  'quoted_status_result',
  'retweeted_status_result',
  'core',
  'legacy',
  'entities',
  'extended_entities',
  'media',
  'card',
  'note_tweet',
  'author',
  'user',
  'quoted_status',
  'retweeted_status',
  'views',
])

/**
 * Scan a bounded number of nested keys for diagnostics only. Direct placement
 * fields are handled separately and shared wrappers must not be counted twice.
 * @param counts - Aggregate counters for the current response.
 * @param roots - Direct placement containers already scanned by the detector.
 */
function inspectNested(counts: StructureCounts, roots: Map<unknown, string>) {
  const seen = new Set(roots.keys())
  let remaining = 128

  /**
   * @param node - A placement-owned metadata container.
   * @param path - Placement-relative path, limited to four levels.
   */
  function visit(node: unknown, path: string[]) {
    const depth = path.length - 1

    if (
      depth > 4
      || remaining <= 0
      || (!isRecord(node) && !Array.isArray(node))
    ) {
      return
    }

    for (const [key, value] of Object.entries(node)) {
      if (remaining-- <= 0) {
        return
      }

      if (SKIP_NESTED.has(key)) {
        continue
      }

      if (depth > 0) {
        const bucket = getCandidate(key)

        if (bucket) {
          const field = describeField(path, key, value)

          addField((counts.fields ??= []), field, 65535)

          if (
            key === 'quick_promote_eligibility'
            || key === 'quickPromoteEligibility'
          ) {
            countStructure(counts, 'quickEligibility')
          }

          countStructure(
            counts,
            bucket === 'unknownAd'
              ? 'nestedAd'
              : bucket === 'unknownSponsor'
                ? 'nestedSponsor'
                : 'nestedPromotion',
          )
        }
      }

      if (value && typeof value === 'object' && !seen.has(value)) {
        seen.add(value)
        visit(value, [...path, Array.isArray(node) ? '[]' : key])
      }
    }
  }

  for (const [root, name] of roots) {
    visit(root, [name])
  }
}
