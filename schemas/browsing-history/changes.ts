/**
 * Notifications broadcast after the browsing history changes.
 */
export const HISTORY_CHANGES = {
  /**
   * A visit was recorded.
   */
  visit: 'visit',
  /**
   * The account or recording scope changed.
   */
  scope: 'scope',
  /**
   * The download links changed.
   */
  links: 'links',
  /**
   * A history write failed.
   */
  error: 'error',
} as const

/**
 * Notification kind sent to open history pages.
 */
export type HistoryChange =
  (typeof HISTORY_CHANGES)[keyof typeof HISTORY_CHANGES]

/**
 * Fields that can be cleared without deleting a visit.
 */
export const HISTORY_FIELDS = {
  /**
   * Stored text preview.
   */
  excerpt: 'excerpt',
  /**
   * Playback activity.
   */
  played: 'played',
} as const

/**
 * One optional field to remove from retained visits.
 */
export type HistoryField = (typeof HISTORY_FIELDS)[keyof typeof HISTORY_FIELDS]

/**
 * Possible final results of locating a post from browsing history.
 */
export const HISTORY_RESULTS = {
  /**
   * The target was located.
   */
  opened: 'opened',
  /**
   * No matching post was found.
   */
  absent: 'absent',
  /**
   * The navigation was cancelled.
   */
  cancel: 'cancel',
  /**
   * The post is still loading.
   */
  pending: 'pending',
  /**
   * The tab did not respond.
   */
  disconnected: 'disconnected',
} as const

/**
 * Final result returned to the history page.
 */
export type HistoryResult =
  (typeof HISTORY_RESULTS)[keyof typeof HISTORY_RESULTS]

/**
 * The content script is waiting for X to mount the target post.
 */
export const HISTORY_WAITING = 'waiting'
