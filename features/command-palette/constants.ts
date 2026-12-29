/**
 * Translation keys shared by the command registry and the build-time pinyin index.
 */
export const COMMAND_LABELS = {
  /**
   * View ad statistics.
   */
  adStatistics: 'commandPalette.adStatistics',
  /**
   * Label for the archive command.
   */
  archive: 'archive.title',
  /**
   * View bookmarks from this author.
   */
  authorBookmarks: 'commandPalette.authorBookmarks',
  /**
   * View downloads from this author.
   */
  authorDownloads: 'commandPalette.authorDownloads',
  /**
   * Copy author handle.
   */
  authorHandle: 'commandPalette.authorHandle',
  /**
   * View browsing history for this author.
   */
  authorHistory: 'commandPalette.authorHistory',
  /**
   * Search posts by this author.
   */
  authorPosts: 'commandPalette.authorPosts',
  /**
   * Copy author profile link.
   */
  authorProfile: 'commandPalette.authorProfile',
  /**
   * Label for the bookmarks command.
   */
  bookmarks: 'bookmarks.title',
  /**
   * Create share card.
   */
  card: 'commandPalette.card',
  /**
   * Label for the changelog command.
   */
  changelog: 'changelog.title',
  /**
   * View relationship changes.
   */
  changes: 'commandPalette.changes',
  /**
   * Copy post link.
   */
  clean: 'commandPalette.clean',
  /**
   * Save the selected photo.
   */
  collectPhoto: 'commandPalette.collectPhoto',
  /**
   * Switch to dark mode.
   */
  darkMode: 'commandPalette.darkMode',
  /**
   * Download media from this post.
   */
  download: 'commandPalette.download',
  /**
   * View download history.
   */
  downloads: 'commandPalette.downloads',
  /**
   * Exit picture-in-picture.
   */
  exitPip: 'player.exitPip',
  /**
   * Report an issue.
   */
  feedback: 'commandPalette.feedback',
  /**
   * View following list.
   */
  following: 'commandPalette.following',
  /**
   * Capture a video frame.
   */
  frame: 'player.frame',
  /**
   * Copy FXTwitter link.
   */
  fx: 'commandPalette.fx',
  /**
   * Label for the help command.
   */
  help: 'guide.title',
  /**
   * Resume hiding ads.
   */
  hideAds: 'commandPalette.hideAds',
  /**
   * Collapse filtered replies again.
   */
  hideReplies: 'commandPalette.hideReplies',
  /**
   * Label for the history command.
   */
  history: 'browsingHistory.title',
  /**
   * Switch to light mode.
   */
  lightMode: 'commandPalette.lightMode',
  /**
   * Mark loaded posts as read.
   */
  markAll: 'reading.all',
  /**
   * Copy Markdown link.
   */
  markdown: 'commandPalette.markdown',
  /**
   * Label for the media command.
   */
  media: 'commandPalette.media',
  /**
   * Label for the note command.
   */
  note: 'commandPalette.notes',
  /**
   * Navigate to the author of the current post.
   */
  openAuthor: 'commandPalette.openAuthor',

  /**
   * Open the focused timeline post in a separate tab.
   */
  openPost: 'archive.openPost',
  /**
   * Match X appearance.
   */
  pageMode: 'commandPalette.pageMode',
  /**
   * Pause interface cleanup.
   */
  pauseCleanup: 'commandPalette.pauseCleanup',
  /**
   * Pause browsing history recording.
   */
  pauseHistory: 'commandPalette.pauseHistory',
  /**
   * Enter picture-in-picture.
   */
  pip: 'player.pip',
  /**
   * Save the video cover.
   */
  poster: 'image.poster',
  /**
   * Copy post ID.
   */
  postId: 'commandPalette.postId',
  /**
   * Cycle playback speed.
   */
  rate: 'player.rate',
  /**
   * Mark as read.
   */
  read: 'commandPalette.read',
  /**
   * Open reader mode.
   */
  reader: 'commandPalette.reader',
  /**
   * Open the reply assistant.
   */
  reply: 'commandPalette.replyAssistant',
  /**
   * Open the source repository.
   */
  repository: 'about.repository',
  /**
   * Restore read post display rules.
   */
  restoreReading: 'commandPalette.restoreReading',
  /**
   * Resume interface cleanup.
   */
  resumeCleanup: 'commandPalette.resumeCleanup',
  /**
   * Resume browsing history recording.
   */
  resumeHistory: 'commandPalette.resumeHistory',
  /**
   * Temporarily show all posts.
   */
  revealReading: 'commandPalette.revealReading',
  /**
   * Label for the settings command.
   */
  settings: 'commandPalette.settings',
  /**
   * Localized qualifier for settings destinations.
   */
  settingsSuffix: 'common.settings',
  /**
   * Label for the shortcuts command.
   */
  shortcuts: 'commandPalette.shortcuts',

  /**
   * Temporarily show ads.
   */
  showAds: 'adStats.start',
  /**
   * Show filtered replies.
   */
  showReplies: 'commandPalette.showReplies',
  /**
   * Summarize conversation with AI.
   */
  summary: 'commandPalette.summary',
  /**
   * Use system appearance.
   */
  systemMode: 'commandPalette.systemMode',
  /**
   * Copy post text.
   */
  text: 'commandPalette.text',
  /**
   * Translate post with AI.
   */
  translate: 'commandPalette.translate',
  /**
   * Mark as unread.
   */
  unread: 'commandPalette.unread',
  /**
   * Download the active video.
   */
  video: 'player.download',
  /**
   * Label for the visibility command.
   */
  visibility: 'visibility.title',
  /**
   * Copy VXTwitter link.
   */
  vx: 'commandPalette.vx',
  /**
   * Visit the localized website.
   */
  website: 'about.website',
} as const

/**
 * Physical letter K also works when Option produces a different character.
 */
export const DEFAULT_SHORTCUT = 'Alt+K'
