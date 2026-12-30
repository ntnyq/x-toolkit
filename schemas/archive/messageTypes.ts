/**
 * Shared archive message identifiers for senders and receivers.
 */
export const ARCHIVE_MESSAGES = {
  /**
   * Apply an action to an archive task.
   */
  action: 'archive-action',
  /**
   * Forward captured posts to the archive.
   */
  capturePosts: 'archive-capture-posts',
  /**
   * Claim an archive task.
   */
  claim: 'archive-claim',
  /**
   * Start an archive task.
   */
  create: 'archive-create',
  /**
   * Disconnect the source tab.
   */
  detach: 'archive-detach',
  /**
   * Focus the active archive tab.
   */
  focus: 'archive-focus',
  /**
   * Remove a saved archive.
   */
  forget: 'archive-forget',
  /**
   * List archive tasks.
   */
  getTasks: 'archive-get-tasks',
  /**
   * Open local archive data.
   */
  local: 'archive-local',
  /**
   * Exchange an archive page.
   */
  page: 'archive-page',
  /**
   * Confirm saved archive output.
   */
  saved: 'archive-saved',
  /**
   * Select archive items.
   */
  select: 'archive-select',
  /**
   * Select a page of archive items.
   */
  selectPage: 'archive-select-page',
  /**
   * Open the archive.
   */
  open: 'open-archive',
  /**
   * Bind a profile to an archive scan.
   */
  bindProfile: 'bind-profile',
  /**
   * Request the current profile.
   */
  getProfile: 'get-profile',
} as const
