import { toRaw } from 'vue'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import {
  commit,
  readFilteredRows,
  readRows,
  withAccountLock,
} from './repository'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkScope } from '~/schemas/bookmarks/scopes'
import type { BookmarkFilters } from '../types'

/**
 * Current selection captured before asynchronous reads.
 */
interface BatchSelection {
  /**
   * Snapshot scope chosen for the operation.
   */
  range: BookmarkScope
  /**
   * Optional single post from the detail panel.
   */
  single?: StoredBookmark
  /**
   * IDs in active sort order.
   */
  ids: string[]
  /**
   * Complete multi-page selection.
   */
  selected: Set<string>
  /**
   * Live sort and filters, cloned before the read.
   */
  filters: BookmarkFilters
  /**
   * Latest search input.
   */
  search: string
  /**
   * Completed attachment counts for status filters.
   */
  savedCounts: Map<string, number>
}
/**
 * @param account - Account and revision being previewed.
 * @param selection - Current library scope.
 * @returns Ordered posts for confirmation.
 */
export async function readBatchPreview(
  account: Account,
  selection: BatchSelection,
) {
  const { range, single, ids, selected, filters, search, savedCounts } =
    selection
  const chosen = single
    ? [single.id]
    : range === BOOKMARK_SCOPES.selected
      ? ids.filter(id => selected.has(id))
      : undefined

  if (
    !single
    && range === BOOKMARK_SCOPES.selected
    && chosen?.length !== selected.size
  ) {
    throw new Error('changed')
  }

  return range === BOOKMARK_SCOPES.filtered
    ? await readFilteredRows(
        account,
        structuredClone(toRaw(filters)),
        search,
        savedCounts,
      )
    : await readRows(account, chosen)
}
/**
 * Commit the confirmed rows under the same account lock used by collection.
 * @param account - Verified owner and expected revision.
 * @param rows - Restored or edited snapshots.
 * @param removed - Explicitly confirmed post IDs.
 * @returns Completion of the revision-checked write.
 */
export function commitBookmarkBatch(
  account: Account,
  rows: StoredBookmark[],
  removed: string[] = [],
) {
  return withAccountLock(account.viewerId, () => commit(account, rows, removed))
}
