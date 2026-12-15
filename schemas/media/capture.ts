import * as v from 'valibot'
import { MEDIA_CAPTURE_CHANNEL } from '~/constants/video'
import { BroadcastReplaySchema } from '~/schemas/replay/broadcast'
import { HlsVideoIdentitySchema } from '~/schemas/replay/video'
import { BroadcastIdSchema } from '~/schemas/shared/identity'
import { RecordSchema } from '~/schemas/shared/object'
import { TimelinePostSchema } from './post'

/**
 * The isolated content script requests the cached posts on this channel.
 */
export const CaptureReadyRequestSchema = v.pipe(
  RecordSchema,
  v.object({
    channel: v.literal(MEDIA_CAPTURE_CHANNEL),
    type: v.literal('ready'),
  }),
)

/**
 * Check the channel before parsing any page-supplied media or playlists.
 */
export const CaptureMessageSchema = v.pipe(
  RecordSchema,
  v.check(message => message['channel'] === MEDIA_CAPTURE_CHANNEL),
  v.variant('type', [
    v.object({ type: v.literal('capture-ready') }),
    v.object({ type: v.literal('post'), post: TimelinePostSchema }),
    v.object({
      type: v.literal('broadcast-replay'),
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
    v.object({ type: v.literal('get-page-videos') }),
    v.object({ type: v.literal('toggle-panel') }),
    v.strictObject({
      type: v.literal('get-captured-hls-video'),
      ...HlsVideoIdentitySchema.entries,
    }),
    v.object({
      type: v.literal('get-captured-broadcast-replay'),
      broadcastId: BroadcastIdSchema,
    }),
  ]),
)
