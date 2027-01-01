/**
 * Session storage is cleared by browser shutdown.
 */
export const FOLLOWING_JOB_KEY = 'followingSyncJob'

/**
 * Shared lifecycle of a background scan and its saved progress.
 */
export const SYNC_STATES = {
  /**
   * Stopped explicitly before committing.
   */
  cancelled: 'cancelled',
  /**
   * The user closed the dedicated tab.
   */
  closed: 'closed',
  /**
   * The full snapshot was committed.
   */
  completed: 'completed',
  /**
   * Collection or storage failed.
   */
  failed: 'failed',
  /**
   * Durable progress awaiting an explicit resume or cancellation.
   */
  paused: 'paused',
  /**
   * A scan currently running in the background.
   */
  running: 'running',
} as const
