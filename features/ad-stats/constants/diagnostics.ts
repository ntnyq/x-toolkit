import { API_SOURCES } from './counters'

/**
 * Request statuses are derived from allowlisted GraphQL variables only.
 */
export const REQUEST_KEYS = [
  'promotedOn',
  'promotedOff',
  'promotedAbsent',
  'promotedUnknown',
  'eligibilityOn',
  'eligibilityOff',
] as const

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
 * List the raw API fields after the derived counters.
 */
export const DIAGNOSTIC_METRICS = [
  'responses',
  'unparsed',
  'apiHits',
  'matched',
  'unmatched',
  'domHits',
  'observed',
  ...API_SOURCES,
] as const

/**
 * Separate variable length histograms from the fixed counters.
 */
export const STRUCTURE_GROUPS = ['metrics', 'fieldPaths', 'typeNames'] as const
