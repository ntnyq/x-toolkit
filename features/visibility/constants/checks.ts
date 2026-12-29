/**
 * Fragment used only on explicitly opened checks. X receives no fragment in HTTP requests.
 */
export const CHECK_FRAGMENT = '#xtk-visibility'

/**
 * Bound observations to a small number of pages even on viral threads.
 */
export const MAX_RESULTS = 500

/**
 * Per-document bounds for observations from normal browsing.
 */
export const MAX_LOCAL_CHECKS = 12

/**
 * Recheck the age on read because browsers suspend timers in inactive tabs.
 */
export const LOCAL_WINDOW_MS = 15 * 60 * 1000

/**
 * Visibility checks exchanged between capture, content and extension contexts.
 */
export const VISIBILITY_MESSAGES = {
  /**
   * Relay reply evidence to the background service.
   */
  captureReply: 'capture-visibility-reply',
  /**
   * Forward captured evidence to the content script.
   */
  check: 'visibility-check',
  /**
   * Read the current profile snapshot.
   */
  get: 'get-visibility',
  /**
   * Open the visibility report.
   */
  open: 'open-visibility',
  /**
   * Read evidence from the current check tab.
   */
  readCheck: 'read-visibility-check',
  /**
   * Read observations collected during normal browsing.
   */
  readLocal: 'read-local-visibility',
} as const
