import type { AdRow } from '../types'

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
