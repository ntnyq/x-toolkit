/**
 * Fragment used only on explicitly opened checks. X receives no fragment in HTTP requests.
 */
export const CHECK_FRAGMENT = '#xtk-visibility'

/**
 * Only temporary documents opened by the report accept navigation commands.
 */
export const AUTO_FRAGMENT = '#xtk-visibility-auto'

/**
 * Accessible labels for the explicit probable spam expansion on X.
 */
export const SPAM_LABEL =
  /^(?:Show probable spam|显示可能的垃圾信息|显示疑似垃圾回复|顯示可能的垃圾訊息|顯示疑似垃圾回覆|スパムの可能性がある返信を表示|스팸일 가능성이 있는 답글 보기)$/i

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
 * Limit conversation visits separately because each parent loads two orders.
 */
export const MAX_REPLY_SAMPLES = 50

/**
 * Persist only the counts, independently from profile data and report recovery.
 */
export const SAMPLE_LIMITS_KEY = 'visibilitySampleLimits'

/**
 * Preserve the original automatic check defaults for new users.
 */
export const DEFAULT_SAMPLE_LIMITS = { posts: 100, replies: 5 }

/**
 * Private runtime port for automatic visibility checks.
 */
export const VISIBILITY_PORT_NAME = 'visibility-check'

/**
 * Visibility checks exchanged between capture, content and extension contexts.
 */
export const VISIBILITY_MESSAGES = {
  /**
   * Advance one step in a temporary check tab.
   */
  advance: 'advance-visibility',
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
