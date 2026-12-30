/**
 * Shared history message identifiers for senders and receivers.
 */
export const HISTORY_MESSAGES = {
  /**
   * List accounts with saved activity.
   */
  accounts: 'visits-accounts',
  /**
   * Request activity for an account.
   */
  activity: 'visits-activity',
  /**
   * Open history for an author.
   */
  author: 'visits-author',
  /**
   * Notify listeners of a history change.
   */
  changed: 'visits-changed',
  /**
   * Count saved visits.
   */
  count: 'visits-count',
  /**
   * Delete selected visits.
   */
  delete: 'visits-delete',
  /**
   * Check for repeated visits.
   */
  duplicates: 'visits-duplicates',
  /**
   * Focus a matching tab.
   */
  focus: 'visits-focus',
  /**
   * Invalidate cached visit data.
   */
  invalidate: 'visits-invalidate',
  /**
   * Resolve links for selected visits.
   */
  links: 'visits-links',
  /**
   * Locate a saved post.
   */
  locate: 'visits-locate',
  /**
   * Request media from saved visits.
   */
  media: 'visits-media',
  /**
   * Open browsing history.
   */
  open: 'visits-open',
  /**
   * Change recording for an account.
   */
  pause: 'visits-pause',
  /**
   * Query saved visits.
   */
  query: 'visits-query',
  /**
   * Record a visit.
   */
  record: 'visits-record',
  /**
   * Save history changes.
   */
  save: 'visits-save',
  /**
   * Resolve the current history scope.
   */
  scope: 'visits-scope',
  /**
   * Scroll to a matching post.
   */
  scroll: 'visits-scroll',
  /**
   * Select a saved visit.
   */
  select: 'visits-select',
  /**
   * Request downloads associated with visits.
   */
  tasks: 'visits-tasks',
  /**
   * Resolve the active viewer.
   */
  viewer: 'visits-viewer',
} as const
