import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import type { VideoDownloadRequest } from '~/features/downloads'

/**
 * Filename template used when no valid custom template is stored.
 */
export const DEFAULT_FILENAME_TEMPLATE =
  '{author}_{date}_{postId}_{index}_{quality}'

/**
 * Maximum filename template length in UTF-16 code units.
 */
export const MAX_FILENAME_TEMPLATE_LENGTH = 160

/**
 * Maximum UTF-8 byte length of a generated filename before the MP4 or GIF extension.
 */
export const MAX_FILENAME_STEM_BYTES = 200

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

/**
 * Lookup used to reject unknown placeholders during template validation.
 */
export const FILENAME_TOKENS = new Set<string>(FILENAME_TOKEN_NAMES)

/**
 * Fixed sample download used to preview filename template expansion.
 */
export const FILENAME_PREVIEW_REQUEST: VideoDownloadRequest = {
  author: 'ntnyq',
  createdAt: '2026-10-02T12:00:00.000Z',
  mediaIndex: 1,
  postId: '2105974296740811141',
  type: DOWNLOAD_MESSAGES.downloadVideo,
  url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1920x1080/sample.mp4',
}
