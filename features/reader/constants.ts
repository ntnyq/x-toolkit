/**
 * Available typography and layout presets in display order.
 */
export const READER_CHOICES = {
  /**
   * System UI or serif text.
   */
  font: ['system', 'serif'],
  /**
   * Extra space per paragraph break in em units.
   */
  gap: [0, 0.5, 1, 1.5],
  /**
   * Unitless line height multipliers.
   */
  height: [1.5, 1.8, 2],
  /**
   * Body font sizes in CSS pixels.
   */
  size: [16, 18, 20, 22, 24],
  /**
   * Automatic or explicit X surface.
   */
  theme: ['auto', 'light', 'dim', 'dark'],
  /**
   * Maximum reading column widths in CSS pixels.
   */
  width: [600, 720, 880],
} as const

/**
 * Independent visibility and position options.
 */
export const READER_TOGGLES = [
  'dividers',
  'media',
  'time',
  'quotes',
  'remember',
] as const
