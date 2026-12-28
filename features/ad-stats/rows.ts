import { API_SOURCES } from './signals'

/**
 * List the raw API fields after the derived counters.
 */
export const DIAGNOSTIC_METRICS = [
  'responses',
  'unparsed',
  'apiHits',
  'matched',
  'unmatched',
  'domHits',
  'observed',
  ...API_SOURCES,
] as const

/**
 * Separate variable length histograms from the fixed counters.
 */
export const STRUCTURE_GROUPS = ['metrics', 'fieldPaths', 'typeNames'] as const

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
   * Detection evidence or JSON type.
   */
  detail?: string
  /**
   * Only validated paths can be copied.
   */
  path?: string
  /**
   * Count since the browser session started.
   */
  session: number
  /**
   * Lifetime count, independent of the session storage read.
   */
  total: number
}

/**
 * @param rows - Counters for the selected diagnostic category.
 * @param query - Substring of the full label or its supporting detail.
 * @returns Nonzero matches in descending lifetime order, then session order.
 */
export function filterAdRows(rows: AdRow[], query: string) {
  const term = query.trim().toLowerCase()

  return rows
    .filter(
      row =>
        (row.session || row.total)
        && `${row.label} ${row.detail ?? ''}`.toLowerCase().includes(term),
    )
    .sort((a, b) => b.total - a.total || b.session - a.session)
}

/**
 * @param path - Complete sanitized schema path.
 * @param width - Viewport width in CSS pixels.
 * @returns A compact label preserving the container and marker when possible.
 */
export function formatFieldPath(path: string, width: number) {
  // The path uses half the dialog width minus its padding and copy button.
  const limit = Math.max(10, Math.min(32, Math.floor((width - 140) / 15)))

  if (path.length <= limit) {
    return path
  }

  const parts = path.split('.')
  const compact = `${parts[0]}…${parts.at(-1)}`

  if (parts.length > 2 && compact.length <= limit) {
    return compact
  }

  const prefix = Math.floor(limit / 3)

  return `${path.slice(0, prefix)}…${path.slice(prefix + 1 - limit)}`
}
