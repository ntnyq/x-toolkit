import { formatCsvRow } from '~/utils/download/csv'
import {
  DIRECTORY_FORMATS,
  RELATIONSHIP_DIRECTIONS,
} from '../constants/directory'
import { FOLLOW_BACK_HISTORY } from '../constants/following'
import { getFollowBackHistory } from '../services/followingStore'
import type { DirectoryFormat } from '../constants/directory'
import type {
  DirectoryRow,
  DirectorySort,
  DirectoryView,
} from '../types/directory'
import type { FollowingSnapshot } from '../types/following'

/**
 * Reuse the case-insensitive comparator across large lists.
 */
const handleCollator = new Intl.Collator('en', { sensitivity: 'base' })

/**
 * Build rows in X order, appending retained exceptions without current profile data.
 * @param snapshot - Selected viewer's latest successful sync.
 * @param view - Active relationship or history filter.
 * @returns Matching rows before search and pagination.
 */
export function getDirectoryRows(
  snapshot: FollowingSnapshot,
  view: DirectoryView,
): DirectoryRow[] {
  const allowed = new Map(snapshot.allowed.map(item => [item.id, item]))

  if (view === 'changes') {
    return (snapshot.changes ?? []).map(({ id, handle, kind, at }) => ({
      id,
      handle,
      event: kind,
      date: new Date(at).toISOString(),
      allowed: allowed.has(id),
    }))
  }

  const date = new Date(snapshot.at).toISOString()
  const rows: DirectoryRow[] = []
  const history =
    view === RELATIONSHIP_DIRECTIONS.outgoing
      ? getFollowBackHistory(snapshot)
      : undefined

  for (const member of snapshot.members) {
    const included = allowed.delete(member.id)

    if (
      view === 'following'
      || (view === 'allowed' && included)
      || (view === member.status
        && (view !== RELATIONSHIP_DIRECTIONS.outgoing || !included))
    ) {
      rows.push({
        ...member,
        date,
        allowed: included,
        ...(history
          ? {
              followBackHistory:
                history[member.id] ?? FOLLOW_BACK_HISTORY.unknown,
            }
          : {}),
      })
    }
  }

  if (view === 'allowed') {
    for (const item of allowed.values()) {
      rows.push({ ...item, date, allowed: true })
    }
  }

  return rows
}

/**
 * Search names and handles without changing the stored follow order.
 * @param rows - Rows from one view.
 * @param query - Optional display name or handle with or without @.
 * @param sort - Primary sort key.
 * @param reversed - Invert native order, descending followers or ascending handles.
 * @returns A new ordered array with missing counts always last.
 */
export function filterDirectory(
  rows: DirectoryRow[],
  query: string,
  sort: DirectorySort,
  reversed: boolean,
) {
  const term = query.trim().replace(/^@/, '').toLowerCase()
  const result = rows.filter(
    item =>
      item.handle.toLowerCase().includes(term)
      || item.name?.toLowerCase().includes(term),
  )

  if (sort === 'order') {
    return reversed ? result.reverse() : result
  }

  const direction = reversed ? -1 : 1

  return result.sort((a, b) => {
    if (sort === 'handle') {
      return direction * handleCollator.compare(a.handle, b.handle)
    }

    if (a.followers === undefined || b.followers === undefined) {
      return (
        Number(a.followers === undefined) - Number(b.followers === undefined)
      )
    }

    return direction * (b.followers - a.followers)
  })
}

/**
 * Serialize the complete filtered view, preserving decimal IDs in JSON.
 * @param rows - All matches in displayed order, including unloaded rows.
 * @param format - User-selected download format.
 * @returns UTF-8 document with a BOM for spreadsheet-compatible CSV.
 */
export function buildDirectoryExport(
  rows: DirectoryRow[],
  format: DirectoryFormat,
) {
  if (format === DIRECTORY_FORMATS.json) {
    return new Blob([JSON.stringify(rows, null, 2)], {
      type: 'application/json;charset=utf-8',
    })
  }

  const fields = [
    'id',
    'handle',
    'name',
    'status',
    'followers',
    'verified',
    'allowed',
    'avatar',
    'event',
    'date',
    ...(rows.some(row => row.followBackHistory)
      ? ['followBackHistory' as const]
      : []),
  ] as const

  return new Blob(
    [
      '\u{FEFF}',
      formatCsvRow([...fields]),
      ...rows.map(row => formatCsvRow(fields.map(key => row[key]))),
    ],
    { type: 'text/csv;charset=utf-8' },
  )
}
