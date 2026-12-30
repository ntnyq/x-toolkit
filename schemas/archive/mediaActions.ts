/**
 * Selection commands for one archived media item.
 */
export const ARCHIVE_MEDIA_ACTIONS = {
  /**
   * Confirm another download even when the item may already be saved.
   */
  force: 'force',
  /**
   * Retry a failed or unavailable item.
   */
  retry: 'retry',
  /**
   * Change whether the item is selected.
   */
  toggle: 'toggle',
} as const

/**
 * Selection commands for one archived media item.
 */
export type ArchiveMediaAction =
  (typeof ARCHIVE_MEDIA_ACTIONS)[keyof typeof ARCHIVE_MEDIA_ACTIONS]
