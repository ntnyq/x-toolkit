import type { InjectionKey } from 'vue'
import type { ReplyPreview } from '../utils/checks'

/**
 * One local recovery record per browser-issued profile tab.
 */
export const RECOVERY_PREFIX = 'visibilityRecovery:'

/**
 * Reject oversized files before decoding a monthly aggregate in memory.
 */
export const MAX_REPORT_BYTES = 2 * 1024 * 1024

/**
 * Public text shared only within the open report, indexed by unique post ID.
 */
export const REPLY_PREVIEWS: InjectionKey<ReadonlyMap<string, ReplyPreview>> =
  Symbol('replyPreviews')

/**
 * Only confirmed sources qualify for either side of a fold difference.
 */
export const FOLD_FILTERS = [
  'allSections',
  'foldChanged',
  'bothFolded',
  'bothMain',
  'unknownSource',
] as const
