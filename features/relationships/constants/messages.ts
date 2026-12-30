/**
 * Shared relationship message identifiers for senders and receivers.
 */
export const RELATIONSHIP_MESSAGES = {
  /**
   * Check following list progress.
   */
  checkFollowing: 'check-following',
  /**
   * Forward following list observations.
   */
  followingSync: 'following-sync',
  /**
   * Read the following list.
   */
  readFollowing: 'read-following',
  /**
   * Change relationship capture settings.
   */
  relationshipsEnabled: 'relationships-enabled',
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
