import { getBadge, readListUser } from './renderer'
import type { Relationship } from './model'

/**
 * The three directions are mutually exclusive. Unknown relationships belong only to All.
 */
export const LIST_FILTERS = ['all', 'mutual', 'outgoing', 'incoming'] as const

/**
 * Each list starts unfiltered, regardless of the previous route or viewer.
 */
export type ListFilter = (typeof LIST_FILTERS)[number]

/**
 * Keep filters on dedicated people lists, away from mixed search results and sidebars.
 * @param url - Current X page.
 * @returns A stable per-list key, including the query on People searches.
 */
export function getListKey(url: URL) {
  const path = url.pathname.replace(/\/$/, '').toLowerCase()

  if (/^\/\w{1,30}\/(?:following|followers|verified_followers)$/.test(path)) {
    return path
  }

  if (path === '/search' && url.searchParams.get('f') === 'user') {
    return `${path}?${url.searchParams.get('q') ?? ''}`
  }

  return ''
}

/**
 * Locate a stable insertion point outside X's recycled timeline cells.
 * @returns The list anchor and mounted account rows, excluding unrelated surfaces.
 */
export function findUserList() {
  const primary =
    document.querySelector('[data-testid="primaryColumn"]')
    ?? document.querySelector('main')

  if (!primary) {
    return
  }

  const rows = [
    ...primary.querySelectorAll<HTMLElement>(
      '[data-testid="UserCell"],[data-slot="user-cell"],[id^="urt:"] > ul > li:has(a > .x-avatar)',
    ),
  ].filter(
    row =>
      !row.closest(
        'article,aside,[role="complementary"],[role="dialog"],[data-testid="sidebarColumn"],[data-base-ui-portal],[data-testid="HoverCard"]',
      )
      && !row.querySelector(
        '[data-testid="UserCell"],[data-slot="user-cell"],article',
      ),
  )
  const first = rows[0]

  if (!first) {
    return
  }

  const section = first.closest<HTMLElement>(
    'section[role="region"],[id^="urt:"],[role="list"],section,ul',
  )
  const wrapper = first.closest<HTMLElement>('[data-testid="cellInnerDiv"]')
  const anchor =
    section && primary.contains(section)
      ? section
      : (wrapper?.parentElement?.parentElement ?? first)

  return {
    anchor:
      anchor === primary || !primary.contains(anchor)
        ? (wrapper ?? first)
        : anchor,
    rows: section ? rows.filter(row => section.contains(row)) : rows,
  }
}

/**
 * Apply a reversible marker to native rows. X retains ownership of display styles,
 * list positions and follow buttons when it recycles a cell.
 * @param users - Current viewer's snapshots indexed by validated lowercase handles.
 * @returns A filter session with explicit restoration on teardown.
 */
export function createListSession(users: ReadonlyMap<string, Relationship>) {
  const hidden = new Set<HTMLElement>()

  /**
   * Release a cell when X reuses it or moves it outside the active list.
   * @param row - Previously hidden account row.
   */
  function restore(row: HTMLElement) {
    delete row.dataset['xtkRelationshipHidden']
    hidden.delete(row)
  }

  /**
   * Undo only this session's changes, retaining native visibility rules.
   */
  function clear() {
    for (const row of hidden) {
      restore(row)
    }
  }

  /**
   * Count mounted users before filtering so all choices remain available.
   * @param rows - Current native list rows, including those hidden by the previous selection.
   * @param selection - Direction relative to the signed-in viewer.
   * @returns Per-direction counts plus the total including unknown accounts.
   */
  function apply(rows: HTMLElement[], selection: ListFilter) {
    const counts = { all: rows.length, mutual: 0, outgoing: 0, incoming: 0 }
    const current = new Set(rows)

    for (const row of hidden) {
      if (!current.has(row)) {
        restore(row)
      }
    }

    for (const row of rows) {
      const user = readListUser(row, users)
      const kind = user && getBadge(user)

      if (kind) {
        counts[kind]++
      }

      if (selection === 'all' || kind === selection) {
        if (hidden.has(row)) {
          restore(row)
        }
      } else if (!Object.hasOwn(row.dataset, 'xtkRelationshipHidden')) {
        row.dataset['xtkRelationshipHidden'] = ''
        hidden.add(row)
      }
    }

    return counts
  }

  return {
    apply,
    clear,
  }
}
