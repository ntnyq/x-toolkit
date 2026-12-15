import * as v from 'valibot'
import { HlsVideoIdentitySchema } from '~/schemas/replay/video'
import { BroadcastIdSchema } from '~/schemas/shared/identity'
import { ForceSchema } from '~/schemas/shared/message'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Request to open a captured broadcast from the source tab or popup.
 */
export const OpenBroadcastReplayRequestSchema = v.pipe(
  RecordSchema,
  v.object({
    type: v.literal('open-broadcast-replay-v1'),
    force: ForceSchema,
    broadcastId: BroadcastIdSchema,
  }),
)

/**
 * The background resolves both IDs from the replay page's sender URL.
 */
export const GetBroadcastReplayRequestSchema = v.pipe(
  RecordSchema,
  v.object({
    type: v.literal('get-broadcast-replay-v1'),
  }),
)

export const OpenHlsVideoRequestSchema = v.pipe(
  RecordSchema,
  v.strictObject({
    type: v.literal('open-hls-video-v1'),
    ...HlsVideoIdentitySchema.entries,
  }),
)

export const GetHlsVideoRequestSchema = v.pipe(
  RecordSchema,
  v.strictObject({ type: v.literal('get-hls-video-v1') }),
)
