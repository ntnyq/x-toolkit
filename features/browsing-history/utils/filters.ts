import { extractPostIdFromUrl } from '~/utils/video/identity'
import type {
  Visit,
  VisitFilters,
  VisitRange,
} from '~/schemas/browsing-history/model'

/**
 * Formats a local calendar day. Date arithmetic preserves daylight-saving transitions.
 */
export function formatDay(time = Date.now(), offset = 0) {
  const date = new Date(time)

  date.setDate(date.getDate() + offset)

  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

/**
 * Inclusive date and post bounds shared by removal and count previews.
 */
export function matchesRange(visit: Visit, range: VisitRange) {
  return (
    (!range.from || visit.day >= range.from)
    && (!range.to || visit.day <= range.to)
    && (!range.postId || visit.postId === range.postId)
  )
}

/**
 * Compiles the search once per query, including exact handles and canonical post links.
 */
export function createVisitFilter(
  filters: VisitFilters,
  downloaded: Set<string>,
) {
  const query = filters.query.trim().toLowerCase()
  const postId = extractPostIdFromUrl(query)

  return (visit: Visit) => {
    if (!matchesRange(visit, filters)) {
      return false
    }

    if (
      filters.kind
      && (filters.kind === 'text'
        ? visit.media.length
        : !visit.media.some(item => item.kind === filters.kind))
    ) {
      return false
    }

    if (
      filters.behavior
      && !(filters.behavior === 'downloaded'
        ? downloaded.has(visit.postId)
        : visit[filters.behavior])
    ) {
      return false
    }

    if (postId) {
      return visit.postId === postId
    }

    const author = visit.author?.toLowerCase()

    if (query.startsWith('@')) {
      return author === query.slice(1)
    }

    return (
      !query
      || !!author?.includes(query)
      || visit.postId.includes(query)
      || !!visit.excerpt?.toLowerCase().includes(query)
    )
  }
}
