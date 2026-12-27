import { formatCsvRow } from '~/utils/download/csv'
import { getFollowBackHistory } from './followingStore'
import type { Member } from './following'
import type {
  FollowBackHistory,
  FollowingChange,
  FollowingSnapshot,
} from './followingStore'

/**
 * Reuse the case-insensitive comparator across large lists.
 */
const handleCollator = new Intl.Collator('en', { sensitivity: 'base' })

/**
 * Dedicated views of the current account. Only outgoing hides exceptions.
 */
export const DIRECTORY_VIEWS = [
  'following',
  'mutual',
  'outgoing',
  'unknown',
  'allowed',
  'changes',
] as const

/**
 * Filter labels correspond to observed history, separate from current status.
 */
export const HISTORY_FILTERS = [
  'all',
  'formerlyMutual',
  'neverObserved',
  'unknown',
] as const

/**
 * Native X order is retained as the stable tie breaker.
 */
export const DIRECTORY_SORTS = ['order', 'followers', 'handle'] as const

/**
 * Account list or chronological event log.
 */
export type DirectoryView = (typeof DIRECTORY_VIEWS)[number]

/**
 * Sort keys supported by the current snapshot.
 */
export type DirectorySort = (typeof DIRECTORY_SORTS)[number]

/**
 * Stored exceptions can outlive their membership in Following.
 */
export interface DirectoryRow extends Omit<Member, 'status'> {
  /**
   * Current relationship, omitted for historical events and former members.
   */
  status?: Member['status']
  /**
   * Historical label only for the non-follower directory and its exports.
   */
  followBackHistory?: FollowBackHistory
  /**
   * Present only for rows describing an observed transition.
   */
  event?: FollowingChange['kind']
  /**
   * Detection or sync time in ISO 8601 format.
   */
  date: string
  /**
   * Current exception flag, independent of historical relationship status.
   */
  allowed: boolean
}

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
    view === 'outgoing' ? getFollowBackHistory(snapshot) : undefined

  for (const member of snapshot.members) {
    const included = allowed.delete(member.id)

    if (
      view === 'following'
      || (view === 'allowed' && included)
      || (view === member.status && (view !== 'outgoing' || !included))
    ) {
      rows.push({
        ...member,
        date,
        allowed: included,
        ...(history
          ? { followBackHistory: history[member.id] ?? 'unknown' }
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
  format: 'csv' | 'json',
) {
  if (format === 'json') {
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
