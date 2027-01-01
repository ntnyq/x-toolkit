/**
 * Publish live controls and progress to extension pages in this session.
 */
export const UNFOLLOW_JOB_KEY = 'unfollowJob'

/**
 * Commands always reference the batch currently displayed by the sender.
 */
export const BATCH_ACTIONS = {
  /**
   * Finish any submitted request and discard the remaining queue.
   */
  cancel: 'cancel',
  /**
   * Block new native submissions.
   */
  pause: 'pause',
  /**
   * Resume only after an explicit user action.
   */
  resume: 'resume',
} as const
