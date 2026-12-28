import { NOTE_LIMITS } from '~/features/notes/model'
import { extractPostIdFromUrl } from '~/utils/video/identity'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'

/**
 * Normalize for matching while retaining original spelling for display.
 */
export function normalize(value: string) {
  return value.normalize('NFKC').trim().toLowerCase()
}

/**
 * Initial filters shared by reset and account changes.
 */
export function createFilters() {
  return {
    query: '',
    groups: [] as string[],
    allGroups: false,
    kinds: [] as string[],
    state: '',
    date: 'first',
    from: '',
    to: '',
    sort: 'first',
  }
}

/**
 * A search projection avoids reading full snapshots or source URLs while filtering.
 */
export function buildIndex(row: StoredBookmark) {
  return {
    id: row.id,
    first: row.first,
    order: row.order,
    published: row.createdAt ? Date.parse(row.createdAt) : 0,
    author: normalize(row.author),
    text: normalize(
      [row.name, row.author, row.text, ...row.domains].join('\n'),
    ),
    groups: row.groups,
    run: row.run,
    completeness: row.completeness,
    expires: row.expires,
    kinds: [
      ...new Set([
        ...row.media.map(item => item.kind),
        ...(row.media.length ? [] : ['text']),
        ...(row.domains.length ? ['link'] : []),
      ]),
    ],
    media: row.media.length,
  }
}

/**
 * Apply intersections across dimensions, with inclusive local calendar boundaries.
 */
export function createMatcher(
  account: Account,
  filters: ReturnType<typeof createFilters>,
  saved: Map<string, number>,
) {
  const query = normalize(filters.query)
  const exact = extractPostIdFromUrl(query)
  const terms = query.split(/\s+/)
  const names = new Map(
    account.groups.map(group => [group.id, normalize(group.name)]),
  )
  const from = filters.from ? new Date(`${filters.from}T00:00:00`).getTime() : 0
  const to = filters.to
    ? new Date(`${filters.to}T23:59:59.999`).getTime()
    : Infinity

  return (item: ReturnType<typeof buildIndex>) => {
    const date = filters.date === 'first' ? item.first : item.published

    if ((from || filters.to) && (!date || date < from || date > to)) {
      return false
    }

    if (
      filters.kinds.length
      && !filters.kinds.some(kind => item.kinds.includes(kind))
    ) {
      return false
    }

    const matches = (id: string) => item.groups.includes(id)

    if (
      filters.groups.length
      && !(filters.allGroups
        ? filters.groups.every(matches)
        : filters.groups.some(matches))
    ) {
      return false
    }

    const count = saved.get(item.id) ?? 0

    switch (filters.state) {
      case 'ungrouped':
        if (item.groups.length) {
          return false
        }

        break
      case 'new':
        if (!item.run || item.run !== account.runs[0]?.id) {
          return false
        }

        break
      case 'none':
      case 'summary':
        if (item.completeness !== filters.state) {
          return false
        }

        break
      case 'saved':
        if (!count || count !== item.media) {
          return false
        }

        break
      case 'partial':
        if (!count || count >= item.media) {
          return false
        }

        break
      case 'refresh':
        if (
          !item.media
          || count === item.media
          || (item.expires ?? 0) > Date.now()
        ) {
          return false
        }

        break
    }

    if (exact) {
      return item.id === exact
    }

    if (!query || item.id === query) {
      return true
    }

    return terms.every(term =>
      term.startsWith('@')
        ? item.author === term.slice(1)
        : item.text.includes(term)
          || item.groups.some(id => names.get(id)?.includes(term)),
    )
  }
}

/**
 * Preserve first-seen order within a run and place unknown dates last.
 */
export function sortMatches(
  matches: Pick<
    ReturnType<typeof buildIndex>,
    'id' | 'first' | 'published' | 'order'
  >[],
  filters: ReturnType<typeof createFilters>,
) {
  const query = normalize(filters.query)

  return matches
    .sort((a, b) => {
      const priority = Number(b.id === query) - Number(a.id === query)

      if (priority) {
        return priority
      }

      if (filters.sort !== 'first' && a.published !== b.published) {
        if (!a.published || !b.published) {
          return a.published ? -1 : 1
        }

        return filters.sort === 'asc'
          ? a.published - b.published
          : b.published - a.published
      }

      return b.first - a.first || a.order - b.order || a.id.localeCompare(b.id)
    })
    .map(row => row.id)
}

/**
 * Skip entire over-limit rows so previews and committed membership agree.
 */
export function planGroups(
  rows: StoredBookmark[],
  ids: string[],
  remove = false,
) {
  const changed: StoredBookmark[] = []
  let skipped = 0

  for (const row of rows) {
    const groups = remove
      ? row.groups.filter(id => !ids.includes(id))
      : [...new Set([...row.groups, ...ids])]

    if (groups.length > NOTE_LIMITS.groups) {
      skipped++
    } else if (groups.length !== row.groups.length) {
      changed.push({ ...row, groups })
    }
  }

  return {
    changed,
    skipped,
    existing: rows.length - skipped - changed.length,
  }
}

/**
 * Filters listed both in navigation and in the narrow-screen drawer.
 */
export const STATES = [
  'all',
  'ungrouped',
  'new',
  'summary',
  'none',
  'refresh',
  'partial',
  'saved',
] as const

/**
 * Keep all media type filters on the same OR dimension.
 */
export const KINDS = [
  'text',
  'link',
  'photo',
  'video',
  'animated_gif',
  'replay',
] as const
