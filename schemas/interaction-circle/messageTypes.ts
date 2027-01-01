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
} as const
