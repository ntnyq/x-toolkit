import type { KeywordFilter } from './utils/keywords'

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
  'timeline',
  'session',
  'day',
  'week',
  'month',
] as const

/**
 * Literal comparisons available in both rule editors.
 */
export const KEYWORD_MATCH_MODES = ['contains', 'word', 'exact'] as const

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
