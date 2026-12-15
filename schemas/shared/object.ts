import { cleanObjectInPlace } from '@ntnyq/utils'
import * as v from 'valibot'
import { isRecord } from '~/utils/isRecord'

/**
 * Reject arrays before reading message fields. Valibot object schemas alone
 * also accept arrays carrying named properties.
 */
export const RecordSchema = v.custom<Record<string, unknown>>(isRecord)

/**
 * Remove discarded optional fields from a fresh schema output. An explicit
 * undefined would overwrite earlier metadata when two captures are merged.
 *
 * @template T - Parsed object type preserved for downstream schema steps.
 * @param output - Newly parsed object to clean in place.
 * @returns The same object with top-level undefined properties removed.
 */
export function omitUndefined<T extends object>(output: T): T {
  cleanObjectInPlace(output, {
    recursive: false,
    cleanNull: false,
    cleanNaN: false,
  })

  return output
}
