import { computed, shallowRef } from 'vue'
import type { Ref } from 'vue'
import type { StoredBookmark } from '~/schemas/bookmarks/model'

/**
 * Inputs shared with the library controller.
 */
interface UseBookmarkSelectionOptions {
  /**
   * Matching records in display order.
   */
  ids: Ref<string[]>
  /**
   * Visible page.
   */
  rows: Ref<StoredBookmark[]>
}

/**
 * Track an explicit selection across pages.
 * @param options - Shared reactive library state.
 * @returns State and operations for the library view.
 */
export function useBookmarkSelection(options: UseBookmarkSelectionOptions) {
  const { ids, rows } = options
  /**
   * Selection is always an explicit frozen set of IDs.
   */
  const selected = shallowRef(new Set<string>())

  /**
   * Current-page check state never implies a cross-page selection.
   */
  const pageChecked = computed(
    () =>
      !!rows.value.length
      && rows.value.every(row => selected.value.has(row.id)),
  )

  /**
   * Add or remove only the IDs currently offered by the caller.
   */
  function select(items: StoredBookmark[], checked: boolean) {
    const next = new Set(selected.value)

    for (const item of items) {
      if (checked) {
        next.add(item.id)
      } else {
        next.delete(item.id)
      }
    }

    selected.value = next
  }

  /**
   * Capture the exact matching IDs at click time.
   */
  function selectAll() {
    selected.value = new Set(ids.value)
  }

  /**
   * Leave the current filters unchanged when cancelling selection.
   */
  function clearSelection() {
    selected.value = new Set()
  }

  return {
    selected,
    pageChecked,
    select,
    selectAll,
    clearSelection,
  }
}
