/**
 * Extension-only commands and the temporary tab poll.
 */
export const CIRCLE_MESSAGES = {
  /**
   * List signed-in tabs and owners with local checkpoints.
   */
  accounts: 'circle-accounts',
  /**
   * Begin a serial scan.
   */
  start: 'circle-start',
  /**
   * Stop the specified scan.
   */
  cancel: 'circle-cancel',
  /**
   * Read rankings and source progress.
   */
  query: 'circle-query',
  /**
   * Release a pending ranking request without stopping collection.
   */
  cancelQuery: 'circle-cancel-query',
  /**
   * Read live counters without loading the ranking.
   */
  progress: 'circle-progress',
  /**
   * Remove one account's cache.
   */
  clear: 'circle-clear',
  /**
   * Drain the next page and advance the hidden list.
   */
  poll: 'circle-poll',
  /**
   * Stop collection in the original document without closing the browser tab.
   */
  release: 'circle-release',
  /**
   * Replace a released, still hidden document once within the same scan.
   */
  navigate: 'circle-navigate',
} as const

/**
 * Disconnect releases a specific ranking even when an extension popup has no tab ID.
 */
export const CIRCLE_QUERY_PORT_PREFIX = 'circle-query:'
