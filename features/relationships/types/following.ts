import type { Viewer } from '~/schemas/browsing-history/model'
import type { Member } from '../utils/following'

/**
 * Evidence from complete scans within a continuous following period.
 */
export type FollowBackHistory = 'formerlyMutual' | 'neverObserved' | 'unknown'

/**
 * Retain the last successful scan and independent exceptions for each viewer.
 */
export interface FollowingSnapshot extends Viewer {
  /**
   * Explicit exceptions survive renames and later list changes.
   */
  allowed: Pick<Member, 'handle' | 'id'>[]
  /**
   * Time of successful completion in milliseconds.
   */
  at: number
  /**
   * All unique accounts including uncertain relationships.
   */
  members: Member[]
  /**
   * Newest detections first. Older snapshots have no history.
   */
  changes?: FollowingChange[]
  /**
   * Per-ID evidence independent of change log rotation. Missing IDs have no history.
   */
  followBackById?: Record<string, FollowBackHistory>
  /**
   * Native actions remain separate from differences between complete scans.
   */
  operations?: UnfollowOperation[]
}

/**
 * A pending entry remains unconfirmed if the settings page closes mid-request.
 */
export interface UnfollowOperation extends Pick<Member, 'handle' | 'id'> {
  /**
   * Attempt time in milliseconds.
   */
  at: number
  /**
   * Only a matching response can confirm success.
   */
  outcome: 'failed' | 'limited' | 'skipped' | 'success' | 'unconfirmed'
  /**
   * Unique attempt, reused when recording its final outcome.
   */
  token: string
}

/**
 * A difference between two complete lists, dated at detection time.
 */
export interface FollowingChange extends Pick<Member, 'handle' | 'id'> {
  /**
   * Completion time of the newer sync in milliseconds.
   */
  at: number
  /**
   * Membership changes and confirmed transitions of the reverse relationship.
   */
  kind: 'added' | 'followedBack' | 'removed' | 'stoppedFollowing'
}

/**
 * Immutable identifiers displayed in the confirmation sheet.
 */
export type UnfollowTarget = Pick<Member, 'handle' | 'id'>
