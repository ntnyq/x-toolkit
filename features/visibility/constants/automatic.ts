/**
 * Reasons for missing or partial automatic visibility evidence.
 */
export const CHECK_REASONS = {
  /**
   * The page identity did not match the expected account.
   */
  identity: 'identity',
  /**
   * The check was interrupted before completion.
   */
  interrupted: 'interrupted',
  /**
   * Collection reached a limit.
   */
  limited: 'limited',
  /**
   * Sign-in is required.
   */
  login: 'login',
  /**
   * No authored posts were available.
   */
  noPosts: 'noPosts',
  /**
   * No replies were available.
   */
  noReplies: 'noReplies',
  /**
   * The requested reply order was unavailable.
   */
  noSort: 'noSort',
  /**
   * No matching suggestion was observed.
   */
  noSuggestion: 'noSuggestion',
  /**
   * The account protects its posts.
   */
  private: 'private',
  /**
   * Pagination stopped yielding new results.
   */
  stalled: 'stalled',
  /**
   * The deadline expired before evidence arrived.
   */
  timeout: 'timeout',
} as const

/**
 * Reply orders supported by the visibility checks.
 */
export const REPLY_SORTS = {
  /**
   * Show the newest replies first.
   */
  recency: 'recency',
  /**
   * Use the default relevance ranking.
   */
  relevance: 'relevance',
} as const

/**
 * Reply orders supported by the visibility checks.
 */
export type ReplySort = (typeof REPLY_SORTS)[keyof typeof REPLY_SORTS]

/**
 * Collect the default ranking before switching to chronological replies.
 */
export const REPLY_SORT_ORDER = [
  REPLY_SORTS.relevance,
  REPLY_SORTS.recency,
] as const

/**
 * Non-thread actions requested by the automatic report.
 */
export const CHECK_ACTIONS = {
  /**
   * Collect authored posts.
   */
  profile: 'profile',
  /**
   * Collect replies and their parent IDs.
   */
  replies: 'replies',
  /**
   * Inspect the latest search results.
   */
  search: 'search',
  /**
   * Look for an exact account suggestion.
   */
  suggest: 'suggest',
} as const

/**
 * The page can continue collecting evidence on the next poll.
 */
export const CHECK_WAITING = 'waiting'
