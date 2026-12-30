/**
 * Tasks available in the assistant, including composer-only rewriting.
 */
export const ASSISTANT_MODES = {
  /**
   * Revise a draft in the composer.
   */
  rewrite: 'rewrite',
  /**
   * Summarize the selected thread.
   */
  summary: 'summary',
  /**
   * Translate the current post.
   */
  translate: 'translate',
} as const

/**
 * Tasks available in the assistant, including composer-only rewriting.
 */
export type AssistantMode =
  (typeof ASSISTANT_MODES)[keyof typeof ASSISTANT_MODES]

/**
 * Post actions in display order, excluding draft editing.
 */
export const READING_MODES = [
  ASSISTANT_MODES.translate,
  ASSISTANT_MODES.summary,
] as const

/**
 * Mode accepted when opening the assistant from a post.
 */
export type ReadingMode = (typeof READING_MODES)[number]

/**
 * Composer tabs keep rewriting first, followed by the post reading modes.
 */
export const COMPOSER_MODES = [
  ASSISTANT_MODES.rewrite,
  ...READING_MODES,
] as const
