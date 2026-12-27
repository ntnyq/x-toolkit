import * as v from 'valibot'

/**
 * Only these placement and evidence pairs may leave the content script.
 */
export const AD_MATCHES = [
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
 * Sparse counters keep empty categories out of storage.
 */
export type AdCounts = Partial<Record<AdMatch, number>>

/**
 * Reject unrelated fields, including identifiers or post data.
 */
export const AdReportSchema = v.strictObject({
  type: v.literal('record-hidden-ads'),
  matches: v.pipe(
    v.array(v.picklist(AD_MATCHES)),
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
    for (const key of AD_MATCHES) {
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
