/**
 * Commands sent from the queue to a file conversion tab.
 */
export const FILE_JOB_ACTIONS = {
  /**
   * Stop the current conversion.
   */
  cancel: 'cancel',
  /**
   * Prepare a failed job for another attempt.
   */
  retry: 'retry',
  /**
   * Start a queued conversion.
   */
  start: 'start',
} as const

/**
 * Commands sent from the queue to a file conversion tab.
 */
export type FileJobAction =
  (typeof FILE_JOB_ACTIONS)[keyof typeof FILE_JOB_ACTIONS]
