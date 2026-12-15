import * as v from 'valibot'
import { RecordSchema } from '~/schemas/shared/object'
import { BroadcastReplaySchema } from './broadcast'

/**
 * The background can report an unavailable replay without an error code.
 */
export const BroadcastReplayResponseSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({ ok: v.literal(true), replay: BroadcastReplaySchema }),
    v.object({ ok: v.literal(false), error: v.optional(v.string()) }),
  ]),
)
