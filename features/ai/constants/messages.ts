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

/**
 * Requests accepted on the assistant port.
 */
export const AI_ACTIONS = {
  /**
   * Generate candidates from the confirmed prompt.
   */
  generate: 'generate',
  /**
   * List available provider models.
   */
  models: 'models',
  /**
   * Open the assistant privacy settings.
   */
  privacy: 'privacy',
  /**
   * Check whether the model catalog is reachable.
   */
  probe: 'probe',
  /**
   * Open the assistant settings.
   */
  settings: 'settings',
  /**
   * Check generation with a sample prompt.
   */
  test: 'test',
} as const
