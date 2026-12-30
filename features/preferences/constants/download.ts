import { MEDIA_KINDS } from '~/constants/media'

/**
 * Number of simultaneous transfers used when the saved limit is invalid.
 */
export const DEFAULT_CONCURRENCY = 3

/**
 * Maximum number of simultaneous transfers offered and accepted.
 */
export const MAX_CONCURRENCY = 6

/**
 * Available placements for the opt-in download icon, in display order.
 */
export const DOWNLOAD_BUTTON_POSITION_OPTIONS = [
  { label: 'settings.positionActionRow', value: 'actionRow' },
  { label: 'settings.positionPostHeader', value: 'postHeader' },
] as const

/**
 * Keeps the existing icon placement when no valid position has been saved.
 */
export const DEFAULT_DOWNLOAD_BUTTON_POSITION =
  'actionRow' satisfies (typeof DOWNLOAD_BUTTON_POSITION_OPTIONS)[number]['value']

/**
 * Media selection modes for double-clicking a post's download icon.
 */
export const MIXED_MEDIA_PRIORITY_OPTIONS = [
  { label: 'settings.preferVideos', value: MEDIA_KINDS.video },
  { label: 'settings.preferImages', value: MEDIA_KINDS.photo },
  { label: 'settings.downloadAll', value: 'all' },
] as const

/**
 * Prefer videos when the user has not saved a mixed-media choice.
 */
export const DEFAULT_MIXED_MEDIA_PRIORITY =
  MEDIA_KINDS.video satisfies (typeof MIXED_MEDIA_PRIORITY_OPTIONS)[number]['value']

/**
 * Available quality preferences and their translation keys, in display order.
 */
export const QUALITY_OPTIONS = [
  { label: 'quality.highest', value: 'highest' },
  { label: 'quality.prefer1080', value: '1080p' },
  { label: 'quality.prefer720', value: '720p' },
  { label: 'quality.smallest', value: 'smallest' },
] as const

/**
 * Quality preference used when the saved choice is missing or invalid.
 */
export const DEFAULT_QUALITY =
  'highest' satisfies (typeof QUALITY_OPTIONS)[number]['value']
