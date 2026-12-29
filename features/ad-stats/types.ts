import type { AD_COUNTERS, AD_MATCHES, OPERATIONS } from './constants/counters'
import type { STRUCTURE_KEYS } from './constants/diagnostics'
import type { TypeCounts } from './utils/diagnostics'
import type { FieldCount } from './utils/fields'

/**
 * A single placement and the evidence that triggered its filter.
 */
export type AdMatch = (typeof AD_MATCHES)[number]

/**
 * Diagnostic events have separate names and never inflate actual hide totals.
 */
export type AdCounter = (typeof AD_COUNTERS)[number]

/**
 * Local and session storage accept only integer counts keyed by known signals.
 */
export type StructureTotals = Partial<
  Record<(typeof STRUCTURE_KEYS)[number], number>
> & { fields?: FieldCount[]; types?: TypeCounts }

/**
 * Totals created before per-operation reporting remain available in the combined view.
 */
export type AdCounts = Partial<
  Record<(typeof STRUCTURE_KEYS)[number] | AdCounter, number>
>
  & StructureTotals & {
    operations?: Partial<Record<(typeof OPERATIONS)[number], StructureTotals>>
  }

/**
 * A diagnostic category aggregated across two storage areas.
 */
export interface AdRow {
  /**
   * Stable identity including the JSON type for field rows.
   */
  key: string
  /**
   * Full localized name or sanitized path before abbreviation.
   */
  label: string
  /**
   * Count since the browser session started.
   */
  session: number
  /**
   * Lifetime count, independent of the session storage read.
   */
  total: number
  /**
   * Detection evidence or JSON type.
   */
  detail?: string
  /**
   * Only validated paths can be copied.
   */
  path?: string
}
