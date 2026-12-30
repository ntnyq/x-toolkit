/**
 * Playback behavior when saved progress is available.
 */
export const RESUME_MODES = {
  /**
   * Offer to resume at the saved position.
   */
  ask: 'ask',
  /**
   * Seek to the saved position immediately.
   */
  auto: 'auto',
  /**
   * Never restore playback progress.
   */
  off: 'off',
} as const

/**
 * Label visibility on the post action bar.
 */
export const POST_BAR_DISPLAYS = {
  /**
   * Show labels when space allows.
   */
  auto: 'auto',
  /**
   * Show only action icons.
   */
  icons: 'icons',
  /**
   * Prefer actions with text labels.
   */
  labels: 'labels',
} as const

/**
 * Settings choices in display order.
 */
export const RESUME_OPTIONS = [
  RESUME_MODES.off,
  RESUME_MODES.auto,
  RESUME_MODES.ask,
] as const

/**
 * Settings choices in display order.
 */
export const POST_BAR_DISPLAY_OPTIONS = [
  POST_BAR_DISPLAYS.auto,
  POST_BAR_DISPLAYS.labels,
  POST_BAR_DISPLAYS.icons,
] as const
