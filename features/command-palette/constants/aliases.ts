/**
 * Maximum distinct aliases stored for a single command.
 */
export const MAX_ALIASES_PER_COMMAND = 5

/**
 * Count Unicode code points in each trimmed alias.
 */
export const MAX_ALIAS_CODE_POINTS = 32

/**
 * Bound the raw message before parsing. Each Unicode code point uses at most two UTF-16 code units.
 */
export const MAX_ALIAS_UTF16_LENGTH = MAX_ALIAS_CODE_POINTS * 2
