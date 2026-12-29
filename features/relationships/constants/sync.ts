/**
 * Limit extraction to public timeline, profile and user-list queries.
 */
export const RELATIONSHIP_PATH =
  /\/graphql\/[^/]+\/(?:HomeTimeline|HomeLatestTimeline|TweetDetail|TweetResultByRestId|UserByScreenName|UserByRestId|UserTweets|UserTweetsAndReplies|UserMedia|SearchTimeline|Following|Followers|BlueVerifiedFollowers|VerifiedFollowers|ListLatestTweetsTimeline|ListTimeline|Bookmarks)$/

/**
 * Expire public profile snapshots after one day.
 */
export const MAX_AGE_MS = 86_400_000

/**
 * Ignore transient server echoes after a completed operation.
 */
export const ACTION_GRACE_MS = 30_000

/**
 * Restrict list collection to documents opened by the sync command.
 */
export const SYNC_FRAGMENT = '#xtk-following'

/**
 * Never split an oversized selection into implicit additional batches.
 */
export const UNFOLLOW_LIMIT = 10

/**
 * Only these profile documents need fresh relationship evidence.
 */
export const UNFOLLOW_FRAGMENT = '#xtk-unfollow-'

/**
 * Serialize settings writes with the final eligibility check and native click.
 */
export const FOLLOWING_WRITE_LOCK = 'xtk-following-write'
