import { getRange, openHistory } from './database'
import { getDownloadedPostIds } from './downloadLinks'
import { createVisitFilter } from './filters'
import type {
  LinkedTask,
  Visit,
  VisitFilters,
} from '~/schemas/browsing-history/model'

/**
 * Seeks by timestamp and post ID so new visits cannot shift page boundaries.
 *
 * @param viewerId - Account whose daily visits are requested.
 * @param filters - Combined text, media, behavior and date constraints.
 * @param tasks - Account-scoped snapshot used by the downloaded filter.
 * @param cursor - Exclusive timestamp and post ID from the previous page.
 * @returns A page of visits, matching count, current task data and reading positions.
 */
export async function queryVisits(
  viewerId: string,
  filters: VisitFilters,
  tasks: LinkedTask[],
  cursor?: [number, string],
) {
  const db = await openHistory()
  const tx = db.transaction(['visits', 'positions'])
  const store = tx.objectStore('visits')
  const positions: Visit[] = []

  for (const { key, source, at } of await tx
    .objectStore('positions')
    .getAll(getRange(viewerId))) {
    const row = await store.get(key)

    if (row) {
      // A later visit on the detail page must not move a timeline bookmark.
      positions.push({ ...row, source, last: at })
    }
  }

  const match = createVisitFilter(filters, getDownloadedPostIds(tasks))
  const isPlayedFilter = filters.behavior === 'played'
  const index = store.index(isPlayedFilter ? 'played' : 'recent')
  const visits: Visit[] = []
  const indexed = !(
    filters.query.trim()
    || filters.kind
    || filters.from
    || filters.to
    || filters.postId
    || (filters.behavior && !isPlayedFilter)
  )
  const upper = [viewerId, Number.MAX_SAFE_INTEGER, '\u{FFFF}']
  const all = IDBKeyRange.bound([viewerId, 0], upper)
  let total = 0
  let hasMore: boolean
  const timestamp = (visit: Visit) =>
    isPlayedFilter ? (visit.played ?? visit.last) : visit.last

  if (indexed) {
    // Most opens need one count and at most 51 cursor reads, regardless of retention.
    total = await index.count(all)
    const range = cursor
      ? IDBKeyRange.bound([viewerId, 0], [viewerId, ...cursor], false, true)
      : all
    let row = await index.openCursor(range, 'prev')

    while (row && visits.length < 50) {
      visits.push(row.value)
      row = await row.continue()
    }

    hasMore = !!row
  } else {
    // Use bounded reads instead of one round trip per row for text and compound filters.
    const range = getRange(viewerId, filters)
    let batchRange = range
    const matches: Visit[] = []

    while (true) {
      const batch = await store.getAll(batchRange, 250)

      for (const visit of batch) {
        if (!match(visit)) {
          continue
        }

        total++
        const time = timestamp(visit)

        if (
          !cursor
          || time < cursor[0]
          || (time === cursor[0] && visit.postId < cursor[1])
        ) {
          matches.push(visit)
        }
      }

      const last = batch.at(-1)

      if (!last || batch.length < 250) {
        break
      }

      batchRange = IDBKeyRange.bound(
        [viewerId, last.day, last.postId],
        range.upper,
        true,
      )
    }

    matches.sort(
      (a, b) => timestamp(b) - timestamp(a) || (a.postId < b.postId ? 1 : -1),
    )
    visits.push(...matches.slice(0, 50))
    hasMore = matches.length > 50
  }

  const last = visits.at(-1)
  const next: [number, string] | undefined = last
    ? [timestamp(last), last.postId]
    : undefined

  await tx.done

  return {
    visits,
    positions: positions.sort((a, b) => b.last - a.last),
    tasks,
    total,
    cursor: hasMore ? next : undefined,
  }
}
