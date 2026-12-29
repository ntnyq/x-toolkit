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
 * Persist the opt-in observation mode separately from the review timer.
 */
export const AD_OBSERVE_KEY = 'cleanup.observeAds'

/**
 * Five minutes in milliseconds. Review never modifies the hiding preferences.
 */
export const AD_REVIEW_MS = 5 * 60 * 1000

/**
 * Allow only aggregate events from the content script.
 */
export const AD_COUNTERS = [
  ...AD_MATCHES,
  ...API_SOURCES,
  'responses',
  'unparsed',
  'matched',
  'observed',
  'observedDom',
] as const

/**
 * Each response increments exactly one operation counter.
 */
export const OPERATIONS = [
  'homeResponses',
  'followingResponses',
  'searchResponses',
  'replyResponses',
] as const

/**
 * Keep the legacy media channel out of ad subscription and delivery.
 */
export const AD_CHANNEL = 'x-toolkit:ad-timeline:v3'
