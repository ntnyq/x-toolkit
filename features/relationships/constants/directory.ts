import { FOLLOW_BACK_HISTORY } from './following'

/**
 * Relationship directions reported for accounts on X.
 */
export const RELATIONSHIP_DIRECTIONS = {
  /**
   * Only the other account follows the viewer.
   */
  incoming: 'incoming',
  /**
   * Both accounts follow each other.
   */
  mutual: 'mutual',
  /**
   * Only the viewer follows the account.
   */
  outgoing: 'outgoing',
  /**
   * The relationship is unavailable.
   */
  unknown: 'unknown',
} as const

/**
 * The three directions are mutually exclusive. Unknown relationships belong only to All.
 */
export const LIST_FILTERS = [
  'all',
  RELATIONSHIP_DIRECTIONS.mutual,
  RELATIONSHIP_DIRECTIONS.outgoing,
  RELATIONSHIP_DIRECTIONS.incoming,
] as const

/**
 * Dedicated views of the current account. Only outgoing hides exceptions.
 */
export const DIRECTORY_VIEWS = [
  'following',
  RELATIONSHIP_DIRECTIONS.mutual,
  RELATIONSHIP_DIRECTIONS.outgoing,
  RELATIONSHIP_DIRECTIONS.unknown,
  'allowed',
  'changes',
] as const

/**
 * Filter labels correspond to observed history, separate from current status.
 */
export const HISTORY_FILTERS = [
  'all',
  FOLLOW_BACK_HISTORY.formerlyMutual,
  FOLLOW_BACK_HISTORY.neverObserved,
  FOLLOW_BACK_HISTORY.unknown,
] as const

/**
 * Native X order is retained as the stable tie breaker.
 */
export const DIRECTORY_SORTS = ['order', 'followers', 'handle'] as const

/**
 * File formats supported by the following directory.
 */
export const DIRECTORY_FORMATS = {
  /**
   * Flat spreadsheet rows.
   */
  csv: 'csv',
  /**
   * Structured directory records.
   */
  json: 'json',
} as const

/**
 * Serialization format for exported following records.
 */
export type DirectoryFormat =
  (typeof DIRECTORY_FORMATS)[keyof typeof DIRECTORY_FORMATS]
