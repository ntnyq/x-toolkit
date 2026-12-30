/**
 * Bound each result page and request thumbnails separately.
 */
export const PAGE_SIZE = 12

/**
 * Bound compressed input and decoded pixels independently.
 */
export const MAX_BYTES = 10 * 1024 * 1024

/**
 * Group names in the settings form and backup directory.
 */
export const MAX_GROUP_NAME_LENGTH = 48

/**
 * Maximum display name length in UTF-16 code units, including localized copy labels.
 */
export const MAX_MEME_NAME_LENGTH = 100

/**
 * Maximum length of one picker query sent to the background service.
 */
export const MAX_SEARCH_QUERY_LENGTH = 100

/**
 * Limit tag and alias text in the editor and each imported search term.
 */
export const MAX_TERM_LENGTH = 512

/**
 * Preserve the end of an imported filename, including its extension.
 */
export const MAX_IMPORT_FILENAME_LENGTH = 255
