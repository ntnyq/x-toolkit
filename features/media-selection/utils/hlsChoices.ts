import { isUndefined } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { MEDIA_KINDS } from '~/constants/media'
import { REPLAY_MESSAGES } from '~/schemas/replay/messageTypes'
import { HlsChoicesSchema } from '~/schemas/replay/queue'
import type { HlsVideoIdentity } from '~/schemas/replay/video'
import type { MediaPost } from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'

/**
 * Keys a playlist lookup by post, one-based position and media ID.
 *
 * @param identity - Captured video identity used for the playlist lookup.
 * @param identity.postId - ID of the post containing the video.
 * @param identity.mediaIndex - One-based position within the post.
 * @param identity.mediaId - Captured ID distinguishing videos at the same position.
 */
export function getHlsKey({ postId, mediaIndex, mediaId }: HlsVideoIdentity) {
  return `${postId}:${mediaIndex}:${mediaId}`
}

/**
 * Lists available HLS videos in post order with one-based media positions.
 *
 * @param posts - Captured posts in display order.
 */
export function listHlsSources(posts: MediaPost[]) {
  return posts.flatMap(post =>
    post.media.flatMap((media, index) =>
      media.kind === MEDIA_KINDS.video
      && media.hasHls
      && isUndefined(media.unavailableReason)
        ? [{ postId: post.id, mediaIndex: index + 1, mediaId: media.id }]
        : [],
    ),
  )
}

/**
 * A failed lookup leaves MP4 and automatic HLS selection available.
 *
 * @param identity - Post position and captured video ID for the lookup.
 * @returns Validated renditions, or an empty array when the lookup fails.
 */
export async function readHlsChoices(
  identity: HlsVideoIdentity,
): Promise<ReplayRendition[]> {
  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: REPLAY_MESSAGES.getHlsChoices,
      ...identity,
    })
    const parsed = v.safeParse(HlsChoicesSchema, response)

    if (parsed.success) {
      return parsed.output
    }
  } catch {
    // The source tab may have navigated during the lookup.
  }

  return []
}
