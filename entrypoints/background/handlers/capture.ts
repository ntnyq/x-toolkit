import * as v from 'valibot'
import { browser } from '#imports'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { HlsVideoSchema } from '~/schemas/replay/video'
import { normalizeBroadcastReplay } from '~/utils/replay/broadcast'
import type { HlsVideoIdentity } from '~/schemas/replay/video'

/**
 * @param id - Reserved queue ID.
 * @returns The only page allowed to claim this replay.
 */
export const getReplayQueueUrl = (id: number) =>
  `${browser.runtime.getURL('/replay.html')}#queue/${id}`

/**
 * @param tabId - Original X tab.
 * @param identity - Expected post and media identifiers.
 * @returns Validated source matching every identifier.
 */
export async function readCapturedVideo(
  tabId: number,
  identity: HlsVideoIdentity,
) {
  const { postId, mediaIndex, mediaId } = identity
  const response: unknown = await browser.tabs.sendMessage(
    tabId,
    {
      type: CAPTURE_MESSAGES.getCapturedHlsVideo,
      postId,
      mediaIndex,
      mediaId,
    },
    { frameId: 0 },
  )
  const result = v.safeParse(HlsVideoSchema, response)

  if (
    result.success
    && result.output.postId === postId
    && result.output.mediaIndex === mediaIndex
    && result.output.mediaId === mediaId
  ) {
    return result.output
  }
}

/**
 * @param tabId - X tab containing the captured broadcast.
 * @param broadcastId - Expected broadcast.
 * @returns Matching replay metadata when available.
 */
export async function readCapturedReplay(tabId: number, broadcastId: string) {
  const response: unknown = await browser.tabs.sendMessage(
    tabId,
    { type: CAPTURE_MESSAGES.getCapturedBroadcastReplay, broadcastId },
    { frameId: 0 },
  )
  const replay = normalizeBroadcastReplay(response)

  if (replay?.post.broadcastId === broadcastId) {
    return replay
  }
}
