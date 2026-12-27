import * as v from 'valibot'
import { API_SOURCES } from './signals'
import { STRUCTURE_KEYS, StructureSchema } from './structure'

/**
 * Only actual hides contribute to the existing placement totals.
 */
export const AD_MATCHES = [
  'home:api',
  'home:both',
  'search:api',
  'search:both',
  'replies:api',
  'replies:both',
  'home:indicator',
  'home:header',
  'home:link',
  'search:indicator',
  'search:header',
  'replies:indicator',
  'replies:header',
  'trend:indicator',
  'account:indicator',
  'sidebar:slot',
] as const

/**
 * The same key is used in separate session and local storage areas.
 */
export const AD_STATS_KEY = 'cleanup.adCounts'

/**
 * Absolute expiry synchronizes review across existing and newly opened tabs.
 */
export const AD_REVIEW_KEY = 'cleanup.reviewUntil'

/**
 * Five minutes in milliseconds. Review never modifies the hiding preferences.
 */
export const AD_REVIEW_MS = 5 * 60 * 1000

/**
 * A single placement and the evidence that triggered its filter.
 */
export type AdMatch = (typeof AD_MATCHES)[number]

/**
 * Allow only aggregate events from the content script.
 */
export const AD_COUNTERS = [
  ...AD_MATCHES,
  ...API_SOURCES,
  'responses',
  'unparsed',
  'matched',
] as const

/**
 * Diagnostic events have separate names and never inflate actual hide totals.
 */
export type AdCounter = (typeof AD_COUNTERS)[number]

/**
 * Local and session storage accept only integer counts keyed by known signals.
 */
export type AdCounts = Partial<
  Record<AdCounter | (typeof STRUCTURE_KEYS)[number], number>
>

/**
 * Reject unrelated fields, including identifiers or post data.
 */
export const AdReportSchema = v.strictObject({
  type: v.literal('record-hidden-ads'),
  structure: v.optional(StructureSchema),
  matches: v.pipe(
    v.array(v.picklist(AD_COUNTERS)),
    v.minLength(1),
    v.maxLength(256),
  ),
})

/**
 * @param value - Untrusted storage value.
 * @returns Valid, nonnegative counters only.
 */
export function readAdCounts(value: unknown): AdCounts {
  const counts: AdCounts = {}

  if (value && typeof value === 'object') {
    for (const key of [...AD_COUNTERS, ...STRUCTURE_KEYS]) {
      const count: unknown = Reflect.get(value, key)

      if (
        typeof count === 'number'
        && Number.isSafeInteger(count)
        && count > 0
      ) {
        counts[key] = count
      }
    }
  }

  return counts
}
