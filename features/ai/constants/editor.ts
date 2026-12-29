/**
 * All bindings are scoped to one composer or its candidate list.
 */
export const COMMANDS = [
  'generate',
  'regenerate',
  'cancel',
  'previous',
  'next',
  'replace',
] as const

/**
 * Available annotation fields in result order.
 */
export const EXPLANATIONS = [
  'meaning',
  'tone',
  'idioms',
  'differences',
] as const

/**
 * Serialize options pages and background preference writes on the extension origin.
 */
export const AI_SETTINGS_LOCK = 'x-toolkit:ai-settings'
