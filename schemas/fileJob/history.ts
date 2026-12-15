import * as v from 'valibot'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * A saved file retains its native download ID and blob URL for later matching.
 * Keys may be image URLs, GIF media IDs or legacy post/position pairs.
 */
export const FileHistoryRecordSchema = v.pipe(
  RecordSchema,
  v.object({
    key: v.pipe(v.string(), v.nonEmpty()),
    id: v.pipe(SafeIntegerSchema, v.minValue(0)),
    url: v.pipe(v.string(), v.startsWith('blob:')),
  }),
)
