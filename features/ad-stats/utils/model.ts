import * as v from 'valibot'
import { AD_COUNTERS, OPERATIONS } from '../constants/counters'
import { STRUCTURE_KEYS } from '../constants/diagnostics'
import { AD_MESSAGES } from '../constants/messages'
import { addType, isTypeName } from './diagnostics'
import { addField, FieldSchema } from './fields'
import { StructureSchema } from './structure'
import type { AdCounts } from '../types'

/**
 * Reject unrelated fields, including identifiers or post data.
 */
export const AdReportSchema = v.strictObject({
  type: v.literal(AD_MESSAGES.recordHiddenAds),
  structure: v.optional(StructureSchema),
  matches: v.pipe(
    v.array(v.picklist(AD_COUNTERS)),
    v.minLength(1),
    v.maxLength(256),
  ),
})

/**
 * @param value - Untrusted storage value.
 * @param combined - Include hidden and matched totals only at the top level.
 * @returns Valid, nonnegative counters only.
 */
function readTotals(value: unknown, combined: boolean): AdCounts {
  const counts: AdCounts = {}

  if (value && typeof value === 'object') {
    const fields: unknown = Reflect.get(value, 'fields')

    if (Array.isArray(fields)) {
      for (const field of fields.slice(0, 32)) {
        const result = v.safeParse(FieldSchema, field)

        if (result.success) {
          addField((counts.fields ??= []), result.output)
        }
      }
    }

    const types: unknown = Reflect.get(value, 'types')

    if (Array.isArray(types)) {
      for (const item of types.slice(0, 32)) {
        if (!item || typeof item !== 'object') {
          continue
        }

        const name: unknown = Reflect.get(item, 'name')
        const count: unknown = Reflect.get(item, 'count')

        if (
          typeof name === 'string'
          && isTypeName(name)
          && typeof count === 'number'
          && Number.isSafeInteger(count)
          && count > 0
        ) {
          addType((counts.types ??= []), name, count)
        }
      }
    }

    for (const key of combined
      ? [...AD_COUNTERS, ...STRUCTURE_KEYS]
      : STRUCTURE_KEYS) {
      const count: unknown = Reflect.get(value, key)

      if (
        typeof count === 'number'
        && Number.isSafeInteger(count)
        && count > 0
      ) {
        counts[key] = count
      }
    }
  }

  return counts
}

/**
 * @param value - Stored counts in either session or local storage.
 * @returns Validated combined totals and optional per-operation breakdowns.
 */
export function readAdCounts(value: unknown): AdCounts {
  const counts = readTotals(value, true)

  if (value && typeof value === 'object') {
    const operations: unknown = Reflect.get(value, 'operations')

    if (operations && typeof operations === 'object') {
      for (const key of OPERATIONS) {
        const raw: unknown = Reflect.get(operations, key)

        if (raw && typeof raw === 'object') {
          ;(counts.operations ??= {})[key] = readTotals(raw, false)
        }
      }
    }
  }

  return counts
}
