/**
 * Hashes are public deep links shared by the welcome page and timeline.
 */
export const PREFERENCE_SECTIONS = [
  { icon: 'postBar', id: 'post-bar', label: 'postBar.title' },
  { icon: 'download', id: 'downloads', label: 'settings.downloads' },
  { icon: 'video', id: 'player', label: 'player.title' },
  { icon: 'users', id: 'relationships', label: 'relationships.title' },
  { icon: 'images', id: 'memes', label: 'memes.title' },
  { icon: 'note', id: 'notes', label: 'notes.title' },
  { icon: 'book', id: 'reading', label: 'reading.title' },
  { icon: 'bookmark', id: 'bookmarks', label: 'bookmarks.settings' },
  { icon: 'history', id: 'browsing-history', label: 'browsingHistory.title' },
  { icon: 'settings', id: 'interface-cleanup', label: 'cleanup.title' },
  { icon: 'book', id: 'ai', label: 'ai.title' },
  { icon: 'palette', id: 'appearance', label: 'theme.title' },
  { icon: 'settings', id: 'shortcuts', label: 'commandPalette.shortcuts' },
  { icon: 'help', id: 'help', label: 'guide.title' },
  { icon: 'info', id: 'about', label: 'about.title' },
] as const
