/**
 * The background writer and options-only operations share the extension origin.
 */
export const COMMAND_LOCK = 'x-toolkit:command-preferences'

/**
 * The portable subset excludes usage history and recording preferences.
 */
export const CONFIG_KEYS = [
  'commandEnabled',
  'commandShortcut',
  'commandBindings',
  'pinnedCommands',
  'commandPinHistory',
  'hiddenCommands',
  'commandAliases',
]

/**
 * Keys required to recompute both usage lists under the same lock.
 */
export const USAGE_KEYS = [
  'commandFrequency',
  'commandCounts',
  'commandRecentEnabled',
  'recentCommands',
]
