import * as v from 'valibot'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { BroadcastReplaySchema } from '~/schemas/replay/broadcast'
import { HlsVideoIdentitySchema } from '~/schemas/replay/video'
import { BroadcastIdSchema } from '~/schemas/shared/identity'
import { RecordSchema } from '~/schemas/shared/object'
import { CAPTURE_MESSAGES } from './messageTypes'
import { TimelinePostSchema } from './post'

/**
 * The isolated content script requests the cached posts on this channel.
 */
export const CaptureReadyRequestSchema = v.pipe(
  RecordSchema,
  v.object({
    channel: v.literal(MEDIA_CAPTURE_CHANNEL),
    type: v.literal(CAPTURE_MESSAGES.ready),
  }),
)

/**
 * Check the channel before parsing any page-supplied media or playlists.
 */
export const CaptureMessageSchema = v.pipe(
  RecordSchema,
  v.check(message => message['channel'] === MEDIA_CAPTURE_CHANNEL),
  v.variant('type', [
    v.object({ type: v.literal(CAPTURE_MESSAGES.captureReady) }),
    v.object({
      type: v.literal(CAPTURE_MESSAGES.post),
      post: TimelinePostSchema,
    }),
    v.object({
      type: v.literal(CAPTURE_MESSAGES.broadcastReplay),
      replay: BroadcastReplaySchema,
    }),
  ]),
)

/**
 * Requests from extension pages and the background to the isolated script.
 */
export const ContentRequestSchema = v.pipe(
  RecordSchema,
  v.variant('type', [
    v.object({
      type: v.literal(CAPTURE_MESSAGES.getPageVideos),
      poll: v.optional(v.boolean()),
    }),
    v.object({ type: v.literal(CAPTURE_MESSAGES.togglePanel) }),
    v.strictObject({
      type: v.literal(CAPTURE_MESSAGES.getCapturedHlsVideo),
      ...HlsVideoIdentitySchema.entries,
    }),
    v.object({
      type: v.literal(CAPTURE_MESSAGES.getCapturedBroadcastReplay),
      broadcastId: BroadcastIdSchema,
    }),
  ]),
)
