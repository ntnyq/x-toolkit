import type { DownloadRequest } from '~/features/downloads/types'

/**
 * Filename template used when no valid custom template is stored.
 */
export const DEFAULT_FILENAME_TEMPLATE =
  '{author}_{date}_{postId}_{index}_{quality}'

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
 * Maximum filename template length in UTF-16 code units.
 */
export const MAX_FILENAME_TEMPLATE_LENGTH = 160

/**
 * Maximum UTF-8 byte length of a generated filename before the MP4 or GIF extension.
 */
export const MAX_FILENAME_STEM_BYTES = 200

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

/**
 * Keeps the existing icon placement when no valid position has been saved.
 */
export const DEFAULT_DOWNLOAD_BUTTON_POSITION =
  'actionRow' satisfies (typeof DOWNLOAD_BUTTON_POSITION_OPTIONS)[number]['value']

/**
 * Replacement tokens accepted in a download filename template.
 */
export const FILENAME_TOKEN_NAMES = [
  'author',
  'date',
  'postId',
  'index',
  'quality',
  'sourceAuthor',
  'sourcePostId',
] as const

export const FILENAME_TOKENS = new Set<string>(FILENAME_TOKEN_NAMES)

/**
 * Fixed sample download used to preview filename template expansion.
 */
export const FILENAME_PREVIEW_REQUEST: DownloadRequest = {
  author: 'ntnyq',
  createdAt: '2026-10-02T12:00:00.000Z',
  mediaIndex: 1,
  postId: '2105974296740811141',
  type: 'download-video',
  url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1920x1080/sample.mp4',
}
