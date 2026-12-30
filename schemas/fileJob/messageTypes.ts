/**
 * Shared file job message identifiers for senders and receivers.
 */
export const FILE_JOB_MESSAGES = {
  /**
   * Exchange file task details.
   */
  fileTask: 'file-task',
  /**
   * Control a file task.
   */
  fileTaskAction: 'file-task-action',
  /**
   * Restore the conversion job for a tab.
   */
  getGifJob: 'get-gif-job',
  /**
   * Notify the job that image access was granted.
   */
  imageAccessGranted: 'image-access-granted',
  /**
   * Signal that a task can receive commands.
   */
  readyFileTask: 'ready-file-task',
  /**
   * Release a conversion tab.
   */
  releaseGifPage: 'release-gif-page',
  /**
   * Report file task progress.
   */
  updateFileTask: 'update-file-task',
} as const
