/**
 * Private runtime port for assistant replies.
 */
export const AI_PORT_NAME = 'ai-reply'

/**
 * Assistant preference updates handled by the background service.
 */
export const AI_MESSAGES = {
  /**
   * Clear assistant history.
   */
  clearHistory: 'clear-ai-history',
  /**
   * Remember a selected output language.
   */
  rememberLanguage: 'remember-ai-language',
  /**
   * Save default writing preferences.
   */
  saveDefaults: 'save-ai-defaults',
} as const
