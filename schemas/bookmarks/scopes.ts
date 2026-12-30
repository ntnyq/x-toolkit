/**
 * Bookmark ranges shared by backups and bulk actions.
 */
export const BOOKMARK_SCOPES = {
  /**
   * Include the entire account.
   */
  all: 'all',
  /**
   * Include all rows matching the current filters.
   */
  filtered: 'filtered',
  /**
   * Include only explicitly selected rows.
   */
  selected: 'selected',
} as const

/**
 * Range of bookmarks included in a bulk operation.
 */
export type BookmarkScope =
  (typeof BOOKMARK_SCOPES)[keyof typeof BOOKMARK_SCOPES]
