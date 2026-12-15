import * as v from 'valibot'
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
