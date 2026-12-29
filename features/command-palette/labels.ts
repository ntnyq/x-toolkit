/**
 * Translation keys shared by the command registry and the build-time pinyin index.
 */
export const COMMAND_LABELS = {
  /**
   * Copy post link.
   */
  clean: 'commandPalette.clean',
  /**
   * Copy Markdown link.
   */
  markdown: 'commandPalette.markdown',
  /**
   * Copy FXTwitter link.
   */
  fx: 'commandPalette.fx',
  /**
   * Copy VXTwitter link.
   */
  vx: 'commandPalette.vx',
  /**
   * Copy post text.
   */
  text: 'commandPalette.text',
  /**
   * Open reader mode.
   */
  reader: 'commandPalette.reader',
  /**
   * Create share card.
   */
  card: 'commandPalette.card',
  /**
   * Translate post with AI.
   */
  translate: 'commandPalette.translate',
  /**
   * Summarize conversation with AI.
   */
  summary: 'commandPalette.summary',
  /**
   * Download media from this post.
   */
  download: 'commandPalette.download',
  /**
   * Mark as read.
   */
  read: 'commandPalette.read',
  /**
   * Mark as unread.
   */
  unread: 'commandPalette.unread',
  /**
   * Show filtered replies.
   */
  showReplies: 'commandPalette.showReplies',
  /**
   * Collapse filtered replies again.
   */
  hideReplies: 'commandPalette.hideReplies',
  /**
   * Pause interface cleanup.
   */
  pauseCleanup: 'commandPalette.pauseCleanup',
  /**
   * Resume interface cleanup.
   */
  resumeCleanup: 'commandPalette.resumeCleanup',
  /**
   * Pause browsing history recording.
   */
  pauseHistory: 'commandPalette.pauseHistory',
  /**
   * Resume browsing history recording.
   */
  resumeHistory: 'commandPalette.resumeHistory',
  /**
   * View download history.
   */
  downloads: 'commandPalette.downloads',

  /**
   * Label for the visibility command.
   */
  visibility: 'visibility.title',
  /**
   * Label for the note command.
   */
  note: 'commandPalette.notes',
  /**
   * Label for the archive command.
   */
  archive: 'archive.title',
  /**
   * Label for the media command.
   */
  media: 'commandPalette.media',
  /**
   * Label for the bookmarks command.
   */
  bookmarks: 'bookmarks.title',
  /**
   * Label for the settings command.
   */
  settings: 'commandPalette.settings',
  /**
   * Label for the shortcuts command.
   */
  shortcuts: 'commandPalette.shortcuts',
  /**
   * Label for the changelog command.
   */
  changelog: 'changelog.title',
  /**
   * Label for the help command.
   */
  help: 'guide.title',
  /**
   * Label for the history command.
   */
  history: 'browsingHistory.title',
  /**
   * Localized qualifier for settings destinations.
   */
  settingsSuffix: 'common.settings',
} as const
