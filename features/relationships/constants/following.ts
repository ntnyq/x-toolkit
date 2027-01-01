/**
 * Evidence collected during the current following period.
 */
export const FOLLOW_BACK_HISTORY = {
  /**
   * A previous scan observed a mutual relationship.
   */
  formerlyMutual: 'formerlyMutual',
  /**
   * Consecutive scans found no follow-back.
   */
  neverObserved: 'neverObserved',
  /**
   * There is too little history to classify the relationship.
   */
  unknown: 'unknown',
} as const

/**
 * Differences between complete following scans.
 */
export const FOLLOWING_CHANGES = {
  /**
   * A new account appeared in the list.
   */
  added: 'added',
  /**
   * The relationship became mutual.
   */
  followedBack: 'followedBack',
  /**
   * An account left the list.
   */
  removed: 'removed',
  /**
   * The account stopped following the viewer.
   */
  stoppedFollowing: 'stoppedFollowing',
} as const

/**
 * Final responses recognized by the native unfollow bridge.
 */
export const UNFOLLOW_RESULTS = {
  /**
   * The operation failed.
   */
  failed: 'failed',
  /**
   * X limited the request.
   */
  limited: 'limited',
  /**
   * X confirmed the unfollow.
   */
  success: 'success',
} as const

/**
 * Final responses recognized by the native unfollow bridge.
 */
export type UnfollowResult =
  (typeof UNFOLLOW_RESULTS)[keyof typeof UNFOLLOW_RESULTS]

/**
 * Stored outcomes also include operations without a final response.
 */
export const UNFOLLOW_OUTCOMES = {
  ...UNFOLLOW_RESULTS,
  /**
   * Eligibility changed before dispatch.
   */
  skipped: 'skipped',
  /**
   * The request was recorded without a confirmed response.
   */
  unconfirmed: 'unconfirmed',
} as const

/**
 * Bounded local history per viewer, independent of the size of the current list.
 */
export const HISTORY_LIMIT = 1000

/**
 * History actions use the same eligible outcomes in settings and the worker.
 * Each action retries only its own outcome after a fresh relationship check.
 */
export const UNFOLLOW_RETRY_GROUPS = [
  { label: 'unfollow.retryFailed', outcome: UNFOLLOW_RESULTS.failed },
  {
    label: 'unfollow.retryUnconfirmed',
    outcome: UNFOLLOW_OUTCOMES.unconfirmed,
  },
  { label: 'unfollow.retryLimited', outcome: UNFOLLOW_RESULTS.limited },
  { label: 'unfollow.retrySkipped', outcome: UNFOLLOW_OUTCOMES.skipped },
] as const

/**
 * Steps recognized by the unfollow bridge.
 */
export const UNFOLLOW_PHASES = {
  /**
   * Check whether the document still owns the request.
   */
  check: 'check',
  /**
   * Confirm the native operation.
   */
  commit: 'commit',
  /**
   * Check the viewer and open the native confirmation.
   */
  prepare: 'prepare',
  /**
   * Read the observed outcome.
   */
  result: 'result',
} as const

/**
 * Intermediate responses that must never be recorded as final outcomes.
 */
export const UNFOLLOW_SIGNALS = {
  /**
   * The user took control of the temporary profile.
   */
  detached: 'detached',
  /**
   * Connectivity was lost while loading the profile or awaiting confirmation.
   */
  network: 'network',
  /**
   * The bridge explicitly refused the commit before clicking the native button.
   */
  offlineBeforeSubmit: 'offlineBeforeSubmit',
  /**
   * The native confirmation can now be submitted.
   */
  ready: 'ready',
  /**
   * A profile or confirmation deadline elapsed.
   */
  timeout: 'timeout',
  /**
   * A different signed-in viewer invalidates the entire review.
   */
  viewerChanged: 'viewerChanged',
  /**
   * The page has not supplied enough evidence yet.
   */
  wait: 'wait',
} as const

/**
 * Transient interruptions require explicit continuation of the remaining queue.
 */
export type UnfollowPauseReason =
  | typeof UNFOLLOW_SIGNALS.network
  | typeof UNFOLLOW_SIGNALS.timeout
