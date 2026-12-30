import type { KeywordFilter } from './utils/keywords'

/**
 * Duplicate checks that outlive a single timeline.
 */
export const DUPLICATE_WINDOWS = {
  /**
   * Retain matches for one day.
   */
  day: 'day',
  /**
   * Retain matches for thirty days.
   */
  month: 'month',
  /**
   * Use the current browser session.
   */
  session: 'session',
  /**
   * Retain matches for seven days.
   */
  week: 'week',
} as const

/**
 * Retention window accepted by the shared duplicate store.
 */
export type DuplicateWindow =
  (typeof DUPLICATE_WINDOWS)[keyof typeof DUPLICATE_WINDOWS]

/**
 * How to show posts marked as read.
 */
export const READING_DISPLAYS = {
  /**
   * Add a reading indicator.
   */
  badge: 'badge',
  /**
   * Hide the body behind a reveal control.
   */
  collapse: 'collapse',
  /**
   * Reduce the post opacity.
   */
  dim: 'dim',
} as const

/**
 * Matching rules for filtered replies.
 */
export const KEYWORD_MODES = {
  /**
   * Find a substring.
   */
  contains: 'contains',
  /**
   * Match the complete field.
   */
  exact: 'exact',
  /**
   * Match a whole word.
   */
  word: 'word',
} as const

/**
 * Scope limited to the current timeline, without persistent storage.
 */
export const TIMELINE_SCOPE = 'timeline'

/**
 * Reading preferences in the order used by settings.
 */
export const READING_DISPLAY_OPTIONS = [
  READING_DISPLAYS.badge,
  READING_DISPLAYS.dim,
  READING_DISPLAYS.collapse,
] as const

/**
 * Shared order for matching and localized settings.
 */
export const DUPLICATE_RULES = [
  'post',
  'repost',
  'video',
  'photo',
  'text',
] as const

/**
 * Timeline state stays in the tab unless the user selects a wider scope.
 */
export const DUPLICATE_SCOPES = [
  TIMELINE_SCOPE,
  DUPLICATE_WINDOWS.session,
  DUPLICATE_WINDOWS.day,
  DUPLICATE_WINDOWS.week,
  DUPLICATE_WINDOWS.month,
] as const

/**
 * Literal comparisons available in both rule editors.
 */
export const KEYWORD_MATCH_MODES = [
  KEYWORD_MODES.contains,
  KEYWORD_MODES.word,
  KEYWORD_MODES.exact,
] as const

/**
 * Public fields supplied by the page for a reply.
 */
export const KEYWORD_TARGETS = ['text', 'name', 'handle', 'bio'] as const

/**
 * Empty configuration for new and existing installations.
 */
export const DEFAULT_KEYWORD_FILTER: KeywordFilter = {
  allow: [],
  keepAuthor: true,
  rules: [],
  spaces: true,
}
