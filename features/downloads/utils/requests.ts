import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import {
  DownloadBatchSchema,
  DownloadRequestSchema,
  VideoDownloadRequestSchema,
} from '~/schemas/download/request'
import { normalizeMediaId } from '~/utils/video/identity'
import type { MediaPost, VideoVariant } from '~/types/video'
import type {
  DownloadRequest,
  ImageDownloadRequest,
  VideoDownloadRequest,
} from '../types'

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
    type: DOWNLOAD_MESSAGES.downloadVideo,
    postId: post.id,
    mediaIndex,
    url: variant.url,
    // Count original videos before selection, regardless of rendition count.
    ...(post.text
    && kind !== MEDIA_KINDS.animatedGif
    && kind !== MEDIA_KINDS.photo
      ? {
          videoTitleContext: {
            text: post.text,
            mediaCount: post.media.filter(
              item =>
                item.kind !== MEDIA_KINDS.photo
                && item.kind !== MEDIA_KINDS.animatedGif,
            ).length,
          },
        }
      : {}),
    author: post.author,
    createdAt: post.createdAt,
    ...(mediaId ? { mediaId } : {}),
    ...(kind && kind !== MEDIA_KINDS.photo ? { kind } : {}),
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
  const result = v.safeParse(VideoDownloadRequestSchema, value)

  return result.success ? result.output : undefined
}

/**
 * Builds a separate image request without placing posters in the default batch.
 *
 * @param post - Post containing the photo or video cover.
 * @param mediaIndex - One-based position of the source media.
 * @returns The image request, or undefined for a missing or unavailable image.
 */
export function createImageDownloadRequest(
  post: MediaPost,
  mediaIndex: number,
): ImageDownloadRequest | undefined {
  const media = post.media[mediaIndex - 1]

  if (!media?.imageUrl || !isUndefined(media.unavailableReason)) {
    return
  }

  return {
    type: DOWNLOAD_MESSAGES.downloadImage,
    kind:
      media.kind === MEDIA_KINDS.photo ? MEDIA_KINDS.photo : MEDIA_KINDS.poster,
    postId: post.id,
    mediaIndex,
    url: media.imageUrl,
    mediaId: normalizeMediaId(media.id),
    author: post.author,
    createdAt: post.createdAt,
    sourcePostId: media.sourcePostId,
    sourceAuthor: media.sourceAuthor,
  }
}

/**
 * Keeps the native MP4 boundary separate from validated image tasks.
 *
 * @param value - Untrusted MP4, image or HLS request.
 * @returns A validated request, or undefined when the source or identity is invalid.
 */
export function normalizeDownloadRequest(
  value: unknown,
): DownloadRequest | undefined {
  const result = v.safeParse(DownloadRequestSchema, value)

  return result.success ? result.output : undefined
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
  const result = v.safeParse(DownloadBatchSchema, value)

  return result.success ? result.output.requests : undefined
}
