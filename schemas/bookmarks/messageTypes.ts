/**
 * Shared bookmark message identifiers for senders and receivers.
 */
export const BOOKMARK_MESSAGES = {
  /**
   * Download media from a bookmark.
   */
  bookmarkDownload: 'bookmark-download',
  /**
   * Forward captured bookmark data.
   */
  bookmarkPage: 'bookmark-page',
  /**
   * Open the bookmark library.
   */
  openBookmarks: 'open-bookmarks',
  /**
   * Read bookmarks from the current page.
   */
  readBookmarks: 'read-bookmarks',
  /**
   * Verify the bookmark source.
   */
  verifyBookmarks: 'verify-bookmarks',
  /**
   * Check bookmark collection progress.
   */
  checkBookmarks: 'check-bookmarks',
} as const
