/**
 * Shared relationship message identifiers for senders and receivers.
 */
export const RELATIONSHIP_MESSAGES = {
  /**
   * Check following list progress.
   */
  checkFollowing: 'check-following',
  /**
   * Supply the saved cursor for one native Following continuation.
   */
  continueFollowing: 'xtk-continue-following',
  /**
   * Pause, resume or cancel a specific batch.
   */
  controlBatch: 'control-unfollow-batch',
  /**
   * Forward following list observations.
   */
  followingSync: 'following-sync',
  /**
   * Stop pagination and retain the displayed scan for manual continuation.
   */
  pauseSync: 'pause-following-sync',
  /**
   * Read the following list.
   */
  readFollowing: 'read-following',
  /**
   * Change relationship capture settings.
   */
  relationshipsEnabled: 'relationships-enabled',
  /**
   * Wake the worker when a relationship view needs persisted progress.
   */
  restoreBatch: 'restore-unfollow-batch',
  /**
   * Resume only the displayed interrupted scan.
   */
  resumeSync: 'resume-following-sync',
  /**
   * Start a reviewed batch from settings.
   */
  startBatch: 'start-unfollow-batch',
  /**
   * Start a background scan from settings.
   */
  startSync: 'start-following-sync',
  /**
   * Cancel only the displayed run.
   */
  stopSync: 'stop-following-sync',
  /**
   * Request an unfollow action.
   */
  unfollow: 'unfollow',
  /**
   * Forward evidence for an unfollow action.
   */
  unfollowEvidence: 'unfollow-evidence',
  /**
   * Update stored relationships.
   */
  updateRelationships: 'update-relationships',
} as const
