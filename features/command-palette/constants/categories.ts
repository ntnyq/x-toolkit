import { SURFACE_MODES } from '~/constants/theme'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'

/**
 * Commands without a matching prefix or explicit category remain visible under tools.
 */
export const DEFAULT_COMMAND_CATEGORY = 'commandPalette.categoryTools'

/**
 * Filter order and membership use stable IDs, independent of the active page.
 * Commands without a more specific match appear under tools.
 */
export const COMMAND_CATEGORY_RULES = [
  {
    label: 'commandPalette.categoryPost',
    ids: [
      'clean',
      'markdown',
      'fx',
      'vx',
      'postId',
      'text',
      'openPost',
      'read',
      'unread',
      'card',
      'reader',
      ASSISTANT_MODES.summary,
      ASSISTANT_MODES.translate,
      'reply',
    ],
  },
  {
    label: 'commandPalette.categoryMedia',
    ids: [
      'download',
      'downloads',
      'media',
      'video',
      'frame',
      'poster',
      'pip',
      'exitPip',
      'rate',
    ],
  },
  {
    ids: ['openAuthor', 'note', 'visibility', 'archive'],
    label: 'commandPalette.categoryAuthor',
    prefix: 'author',
    tokenPrefix: '@',
  },
  {
    label: 'commandPalette.categoryPage',
    ids: [
      'markAll',
      'restoreReading',
      'revealReading',
      'hideReplies',
      'showReplies',
      'hideAds',
      'showAds',
      'pauseCleanup',
      'resumeCleanup',
    ],
  },
  { ids: [], label: DEFAULT_COMMAND_CATEGORY },
  {
    ids: ['settings', 'shortcuts', ...Object.values(SURFACE_MODES)],
    label: 'commandPalette.categorySettings',
    prefix: 'settings-',
    tokenLabel: 'common.settings',
    tokenPrefix: '>',
  },
] as const

/**
 * Category labels in the order shown by the shortcut filters.
 */
export const COMMAND_CATEGORIES = COMMAND_CATEGORY_RULES.map(rule => rule.label)

/**
 * Search tokens reserve the same prefixes that local aliases must avoid.
 */
export const CATEGORY_TOKENS = COMMAND_CATEGORY_RULES.map(rule => ({
  key: rule.label,
  label: 'tokenLabel' in rule ? rule.tokenLabel : rule.label,
  prefix: 'tokenPrefix' in rule ? rule.tokenPrefix : '#',
}))
