/**
 * Public X players use a press-control group in the redesigned layout.
 */
export const PLAYER_GROUP =
  '[data-testid="videoPlayer"],[role="group"][data-press-control]'

/**
 * Steps through the configured playback rates.
 */
export const RATE_DIRECTIONS = {
  /**
   * Choose the next slower speed.
   */
  decrease: 'decrease',
  /**
   * Choose the next faster speed.
   */
  increase: 'increase',
} as const

/**
 * Direction of a single playback speed adjustment.
 */
export type RateDirection =
  (typeof RATE_DIRECTIONS)[keyof typeof RATE_DIRECTIONS]
