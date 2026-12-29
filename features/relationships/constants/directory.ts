/**
 * The three directions are mutually exclusive. Unknown relationships belong only to All.
 */
export const LIST_FILTERS = ['all', 'mutual', 'outgoing', 'incoming'] as const

/**
 * Dedicated views of the current account. Only outgoing hides exceptions.
 */
export const DIRECTORY_VIEWS = [
  'following',
  'mutual',
  'outgoing',
  'unknown',
  'allowed',
  'changes',
] as const

/**
 * Filter labels correspond to observed history, separate from current status.
 */
export const HISTORY_FILTERS = [
  'all',
  'formerlyMutual',
  'neverObserved',
  'unknown',
] as const

/**
 * Native X order is retained as the stable tie breaker.
 */
export const DIRECTORY_SORTS = ['order', 'followers', 'handle'] as const
