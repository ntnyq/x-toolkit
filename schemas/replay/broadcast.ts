import * as v from 'valibot'
import { BroadcastPostSchema } from '~/schemas/media/post'
import { ReplayUrlSchema } from '~/schemas/shared/media'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * A captured replay pairs a standalone broadcast with its HLS playlist.
 */
export const BroadcastReplaySchema = v.pipe(
  RecordSchema,
  v.object({
    post: BroadcastPostSchema,
    playlist: ReplayUrlSchema,
  }),
)
