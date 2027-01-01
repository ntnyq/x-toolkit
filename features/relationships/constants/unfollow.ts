import type { UnfollowPreferences } from '../schemas/unfollow'

/**
 * Inclusive bounds shared by numeric controls and the batch runner.
 */
export const UNFOLLOW_RANGES = {
  /**
   * Delay between consecutive profiles in seconds.
   */
  intervalSeconds: [1, 60],
  /**
   * Accounts per confirmed batch.
   */
  limit: [1, 500],
  /**
   * Profile readiness deadline in seconds.
   */
  loadSeconds: [5, 60],
  /**
   * Native result deadline in seconds.
   */
  resultSeconds: [3, 60],
} as const

/**
 * Initial local preferences and restore target.
 */
export const DEFAULT_UNFOLLOW_PREFERENCES: UnfollowPreferences = {
  autoSync: true,
  continueOnFailure: true,
  intervalSeconds: 2,
  limit: 50,
  loadSeconds: 10,
  resultSeconds: 5,
}
