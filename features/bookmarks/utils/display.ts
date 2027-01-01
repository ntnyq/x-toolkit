import type { Group, StoredBookmark } from '~/schemas/bookmarks/model'

/**
 * Match local calendar display to the date input semantics.
 */
export function format(time?: number | string) {
  return time ? new Date(time).toLocaleString() : '—'
}

/**
 * Preserve account group order and first media occurrence for each visible row.
 * @param rows - Current page.
 * @param groups - Account groups in display order.
 * @returns Display data independent of checkbox changes.
 */
export function buildVisibleBookmarks(rows: StoredBookmark[], groups: Group[]) {
  return rows.map(row => {
    const membership = new Set(row.groups)
    const mediaCounts = new Map<
      StoredBookmark['media'][number]['kind'],
      number
    >()

    for (const { kind } of row.media) {
      mediaCounts.set(kind, (mediaCounts.get(kind) ?? 0) + 1)
    }

    return {
      row,
      groups: groups.filter(group => membership.has(group.id)),
      mediaCounts: [...mediaCounts],
    }
  })
}
