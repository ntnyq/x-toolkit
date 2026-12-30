/**
 * Operations accepted from a verified X tab.
 */
export const ACTIVITY_ACTIONS = {
  /**
   * Read the status of a batch of posts.
   */
  lookup: 'lookup',
  /**
   * Mark posts as read.
   */
  mark: 'mark',
  /**
   * Remove read markers.
   */
  unmark: 'unmark',
  /**
   * Clear all read markers for the account.
   */
  clearRead: 'clearRead',
  /**
   * Read the saved reader position.
   */
  position: 'position',
  /**
   * Save the reader position.
   */
  bookmark: 'bookmark',
  /**
   * Look up playback progress.
   */
  resume: 'resume',
  /**
   * Save playback progress.
   */
  save: 'save',
} as const

/**
 * Local operations available only in extension settings.
 */
export const MAINTENANCE_ACTIONS = {
  /**
   * Count read markers.
   */
  countRead: 'countRead',
  /**
   * Count playback records.
   */
  countProgress: 'countProgress',
  /**
   * Count reader positions.
   */
  countPositions: 'countPositions',
  /**
   * Remove saved playback progress.
   */
  clearProgress: 'clearProgress',
  /**
   * Remove saved reader positions.
   */
  clearPositions: 'clearPositions',
} as const

/**
 * Local database operation reserved for settings.
 */
export type MaintenanceAction =
  (typeof MAINTENANCE_ACTIONS)[keyof typeof MAINTENANCE_ACTIONS]
