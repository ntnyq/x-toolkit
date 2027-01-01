/**
 * Hashes are public deep links shared by the welcome page and timeline.
 */
export const PREFERENCE_SECTIONS = [
  { icon: 'postBar', id: 'post-bar', label: 'postBar.title' },
  { icon: 'download', id: 'downloads', label: 'settings.downloads' },
  { icon: 'video', id: 'player', label: 'player.title' },
  { icon: 'users', id: 'relationships', label: 'relationships.title' },
  { icon: 'note', id: 'notes', label: 'notes.title' },
  { icon: 'book', id: 'reading', label: 'reading.title' },
  { icon: 'bookmark', id: 'bookmarks', label: 'bookmarks.settings' },
  { icon: 'history', id: 'browsing-history', label: 'browsingHistory.title' },
  { icon: 'settings', id: 'interface-cleanup', label: 'cleanup.title' },
  { icon: 'book', id: 'ai', label: 'ai.title' },
  { icon: 'palette', id: 'appearance', label: 'theme.title' },
  { icon: 'settings', id: 'shortcuts', label: 'commandPalette.shortcuts' },
  { icon: 'download', id: 'backup', label: 'backup.title' },
  { icon: 'help', id: 'help', label: 'guide.title' },
  { icon: 'info', id: 'about', label: 'about.title' },
] as const

/**
 * Nested destinations accepted by the settings message and the options page.
 */
export const PREFERENCE_SUBPATHS = {
  /**
   * Statistics for interface cleanup rules.
   */
  cleanupStatistics: 'interface-cleanup/statistics',
  /**
   * Recovery list for commands hidden from the palette.
   */
  hiddenCommands: 'shortcuts/hidden',
  /**
   * Recent changes to followed accounts.
   */
  relationshipActivity: 'relationships/activity',
} as const

/**
 * Match browser fragments without duplicating the message payload strings.
 */
export const PREFERENCE_HASHES = {
  /**
   * Open the cleanup diagnostics.
   */
  cleanupStatistics: `#${PREFERENCE_SUBPATHS.cleanupStatistics}`,
  /**
   * Select the hidden commands view.
   */
  hiddenCommands: `#${PREFERENCE_SUBPATHS.hiddenCommands}`,
  /**
   * Select the activity view.
   */
  relationshipActivity: `#${PREFERENCE_SUBPATHS.relationshipActivity}`,
} as const

/**
 * Complete allowlist for the background settings router, including standalone links.
 */
export const PREFERENCE_DESTINATIONS = [
  ...PREFERENCE_SECTIONS.map(section => section.id),
  ...Object.values(PREFERENCE_SUBPATHS),
  'changelog',
  'support',
] as const
