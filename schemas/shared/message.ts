import * as v from 'valibot'
import { RecordSchema } from './object'

/**
 * Duplicate confirmation applies to the entire submission. A present flag
 * must be a boolean, even when a single item is submitted.
 */
export const ForceSchema = v.exactOptional(v.boolean())

/**
 * Common acknowledgement for opening the settings or replay page.
 */
export const AcknowledgementSchema = v.pipe(
  RecordSchema,
  v.object({ ok: v.literal(true) }),
)
