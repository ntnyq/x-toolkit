/**
 * Commands operating on an archive task or account.
 */
export const ARCHIVE_TASK_ACTIONS = {
  /**
   * Pause the scan.
   */
  pause: 'pause',
  /**
   * Resume the scan.
   */
  resume: 'resume',
  /**
   * Finish collecting posts.
   */
  finish: 'finish',
  /**
   * Start media transfers.
   */
  start: 'start',
  /**
   * Pause media transfers.
   */
  suspend: 'suspend',
  /**
   * Cancel this task.
   */
  cancel: 'cancel',
  /**
   * Retry failed downloads.
   */
  retry: 'retry',
  /**
   * Remove this task.
   */
  delete: 'delete',
  /**
   * Remove all tasks for the account.
   */
  deleteAccount: 'deleteAccount',
  /**
   * Check previously saved files.
   */
  check: 'check',
  /**
   * Collect missing posts again.
   */
  refill: 'refill',
} as const

/**
 * Task or account command accepted by the archive manager.
 */
export type ArchiveTaskAction =
  (typeof ARCHIVE_TASK_ACTIONS)[keyof typeof ARCHIVE_TASK_ACTIONS]
