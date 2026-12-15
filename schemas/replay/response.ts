import * as v from 'valibot'
import { HlsVideoSchema } from '~/schemas/replay/video'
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

/**
 * A successful lookup includes the captured playlist. An unavailable video
 * can be reported with just the failure flag.
 */
export const HlsVideoResponseSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({ ok: v.literal(true), video: HlsVideoSchema }),
    v.object({ ok: v.literal(false), error: v.optional(v.string()) }),
  ]),
)
