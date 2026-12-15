import {
  filterFalsy,
  isArray,
  isInteger,
  isNumber,
  uniqueBy,
} from '@ntnyq/utils'
import { MAX_MEDIA_PER_POST } from '~/constants/video'
import { isRecord } from '~/utils/isRecord'
import { isPostId, normalizeMediaId } from '~/utils/video/identity'
import { normalizeImageUrl } from '~/utils/video/images'
import { normalizeMediaAttribution } from '~/utils/video/media'
import { normalizePostMetadata } from '~/utils/video/posts'
import { isVideoMediaKind, normalizeVideoUrl } from '~/utils/video/variants'
import { MAX_DOWNLOAD_BATCH_SIZE } from './constants'
import type { MediaPost, VideoVariant } from '~/types/video'
import type {
  DownloadRequest,
  ImageDownloadRequest,
  VideoDownloadRequest,
} from './types'

/**
 * Builds a single-video request with the post metadata needed for filenames.
 *
 * @param post - Post that owns the selected video.
 * @param mediaIndex - One-based position of the video within the post.
 * @param variant - Selected normalized MP4 version.
 * @returns The message payload for starting the selected download.
 */
export function createVideoDownloadRequest(
  post: MediaPost,
  mediaIndex: number,
  variant: VideoVariant,
): VideoDownloadRequest {
  const media = post.media[mediaIndex - 1]
  const kind = media?.kind
  const mediaId = normalizeMediaId(media?.id)

  return {
    type: 'download-video',
    postId: post.id,
    mediaIndex,
    url: variant.url,
    author: post.author,
    createdAt: post.createdAt,
    ...(mediaId ? { mediaId } : {}),
    ...(kind && kind !== 'photo' ? { kind } : {}),
    ...(media?.sourcePostId ? { sourcePostId: media.sourcePostId } : {}),
    ...(media?.sourceAuthor ? { sourceAuthor: media.sourceAuthor } : {}),
  }
}

/**
 * Validates a single-video message before it reaches the download manager.
 *
 * @param value - Untrusted message with a post identifier, media position, and MP4 URL.
 * @returns A normalized request, or undefined when its type, identity, or URL is invalid.
 */
export function normalizeVideoDownloadRequest(
  value: unknown,
): VideoDownloadRequest | undefined {
  if (
    !isRecord(value)
    || value['type'] !== 'download-video'
    || !isPostId(value['postId'])
  ) {
    return
  }

  const url = normalizeVideoUrl(value['url'])
  const mediaIndex = value['mediaIndex']
  const kind = value['kind']
  const mediaId = normalizeMediaId(value['mediaId'])

  if (
    !url
    || !isNumber(mediaIndex)
    || !isInteger(mediaIndex)
    || mediaIndex < 1
    || mediaIndex > MAX_MEDIA_PER_POST
    || (kind !== undefined && !isVideoMediaKind(kind))
  ) {
    return
  }

  return {
    type: 'download-video',
    postId: value['postId'],
    url,
    mediaIndex,
    ...(mediaId ? { mediaId } : {}),
    ...(kind ? { kind } : {}),
    ...normalizePostMetadata(value),
    ...normalizeMediaAttribution(value),
  }
}

/**
 * Builds a separate image request without placing posters in the default batch.
 */
export function createImageDownloadRequest(
  post: MediaPost,
  mediaIndex: number,
): ImageDownloadRequest | undefined {
  const media = post.media[mediaIndex - 1]

  if (!media?.imageUrl || media.unavailableReason !== undefined) {
    return
  }

  return {
    type: 'download-image',
    kind: media.kind === 'photo' ? 'photo' : 'poster',
    postId: post.id,
    mediaIndex,
    url: media.imageUrl,
    author: post.author,
    createdAt: post.createdAt,
    sourcePostId: media.sourcePostId,
    sourceAuthor: media.sourceAuthor,
  }
}

/**
 * Keeps the native MP4 boundary separate from validated image tasks.
 */
export function normalizeDownloadRequest(
  value: unknown,
): DownloadRequest | undefined {
  if (!isRecord(value) || value['type'] !== 'download-image') {
    return normalizeVideoDownloadRequest(value)
  }

  const { postId, mediaIndex, kind } = value
  const url = normalizeImageUrl(value['url'])

  if (
    !url
    || !isPostId(postId)
    || !isNumber(mediaIndex)
    || !isInteger(mediaIndex)
    || mediaIndex < 1
    || mediaIndex > MAX_MEDIA_PER_POST
    || (kind !== 'photo' && kind !== 'poster')
  ) {
    return
  }

  return {
    type: 'download-image',
    kind,
    postId,
    mediaIndex,
    url,
    ...normalizePostMetadata(value),
    ...normalizeMediaAttribution(value),
  }
}

/**
 * Validates up to 100 distinct post and media pairs, including cross-post batches.
 *
 * @param value - Untrusted batch message containing image or video requests.
 * @returns Validated requests in input order, or undefined if any batch constraint fails.
 */
export function normalizeDownloadBatch(
  value: unknown,
): DownloadRequest[] | undefined {
  if (
    !isRecord(value)
    || value['type'] !== 'download-videos'
    || !isArray(value['requests'])
    || !value['requests'].length
    || value['requests'].length > MAX_DOWNLOAD_BATCH_SIZE
  ) {
    return
  }

  const requests = Array.from(value['requests'], normalizeDownloadRequest)

  if (requests.some(request => !request)) {
    return
  }

  const validRequests = filterFalsy(requests)

  if (
    uniqueBy(
      validRequests,
      request => `${request.postId}:${request.mediaIndex}`,
    ).length !== validRequests.length
  ) {
    return
  }

  return validRequests
}
