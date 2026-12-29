import * as v from 'valibot'

/**
 * Available typography and layout presets in display order.
 */
export const READER_CHOICES = {
  /**
   * Automatic or explicit X surface.
   */
  theme: ['auto', 'light', 'dim', 'dark'],
  /**
   * System UI or serif text.
   */
  font: ['system', 'serif'],
  /**
   * Body font sizes in CSS pixels.
   */
  size: [16, 18, 20, 22, 24],
  /**
   * Unitless line height multipliers.
   */
  height: [1.5, 1.8, 2],
  /**
   * Maximum reading column widths in CSS pixels.
   */
  width: [600, 720, 880],
  /**
   * Extra space per paragraph break in em units.
   */
  gap: [0, 0.5, 1, 1.5],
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
/**
 * Validate stored preferences independently to retain compatible settings.
 */
export const ReaderSettingsSchema = v.object({
  theme: v.fallback(v.picklist(READER_CHOICES.theme), 'auto'),
  font: v.fallback(v.picklist(READER_CHOICES.font), 'system'),
  size: v.fallback(v.picklist(READER_CHOICES.size), 18),
  height: v.fallback(v.picklist(READER_CHOICES.height), 1.8),
  width: v.fallback(v.picklist(READER_CHOICES.width), 720),
  gap: v.fallback(v.picklist(READER_CHOICES.gap), 1),
  /**
   * Restore the wide outline without opening the narrow drawer.
   */
  sidebarOpen: v.fallback(v.boolean(), true),
  dividers: v.fallback(v.boolean(), true),
  media: v.fallback(v.boolean(), true),
  time: v.fallback(v.boolean(), true),
  quotes: v.fallback(v.boolean(), true),
  remember: v.fallback(v.boolean(), true),
})
