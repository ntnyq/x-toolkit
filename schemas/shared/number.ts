import * as v from 'valibot'

/**
 * Finite measurements, including negative sentinels such as an unknown file size.
 */
export const FiniteNumberSchema = v.pipe(v.number(), v.finite())

/**
 * Exact integer identifiers, including negative IDs assigned by the queue.
 */
export const SafeIntegerSchema = v.pipe(v.number(), v.safeInteger())
