/**
 * The first action owns shared preferences. Its partner retains the live label
 * and handler, including for profiles that already assigned both directions.
 */
export const TOGGLES = [
  ['pauseHistory', 'resumeHistory'],
  ['pauseCleanup', 'resumeCleanup'],
  ['pip', 'exitPip'],
  ['read', 'unread'],
  ['showReplies', 'hideReplies'],
  ['revealReading', 'restoreReading'],
  ['showAds', 'hideAds'],
] as const
