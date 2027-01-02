import { computed, reactive, shallowRef, toRaw, watch } from 'vue'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import { useBookmarkDownloads } from '../composables/useBookmarkDownloads'
import { BOOKMARK_PAGE_SIZE, KINDS, STATES } from '../constants'
import { readLinks } from '../utils/media'
import { createFilters, toggleValue } from '../utils/query'
import { queryLibrary, readRows } from '../utils/repository'
import { useBookmarkSelection } from './useBookmarkSelection'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'

/**
 * Inputs shared with the library controller.
 */
interface UseBookmarkQueryOptions {
  /**
   * Report failures for the active query.
   */
  onError: (error: unknown) => void
  /**
   * Whether a scan owns the library.
   */
  isCollecting: () => boolean
}

/**
 * Cancel stale queries and load only the requested page.
 * @param options - Shared reactive library state.
 * @returns State and operations for the library view.
 */
export function useBookmarkQuery(options: UseBookmarkQueryOptions) {
  const { onError, isCollecting } = options
  /**
   * Account chosen by numeric ID, independent of handle changes.
   */
  const owner = shallowRef<Account>()

  /**
   * Query inputs reset selection whenever the scope changes.
   */
  const filters = reactive(createFilters())

  /**
   * Separate raw input from the debounced search.
   */
  const search = shallowRef('')

  /**
   * Matching IDs preserve the selected sort order across pages.
   */
  const ids = shallowRef<string[]>([])

  /**
   * Only show the filtered export count after the current lookup succeeds.
   */
  const isQueryReady = shallowRef(false)

  /**
   * Membership counts for sidebar navigation.
   */
  const counts = shallowRef(new Map<string, number>())

  /**
   * Display at most fifty full snapshots at once.
   */
  const page = shallowRef(0)

  /**
   * Current page snapshots.
   */
  const rows = shallowRef<StoredBookmark[]>([])

  /**
   * Only one detail drawer or action dialog is open at once.
   */
  const detail = shallowRef<StoredBookmark>()

  /**
   * Queue state is separate from the portable snapshot.
   */
  const {
    links: receipts,
    setSavePreview,
    savedCounts,
    queryCounts,
    updateLinks,
  } = useBookmarkDownloads({
    getViewerId: getLibraryViewerId,
    getState: getLibraryFilterState,
    onError,
  })

  // Only the open drawer needs completed filenames outside a save preview.
  const detailLinks = shallowRef<typeof receipts.value>([])

  const links = computed(() =>
    detail.value ? detailLinks.value : receipts.value,
  )

  watch([owner, detail, receipts], async ([account, row], _, cleanup) => {
    let stale = false

    cleanup(() => {
      stale = true
    })

    if (!account || !row) {
      detailLinks.value = []

      return
    }

    try {
      const next = await readLinks(account.viewerId, undefined, {
        postId: row.id,
      })

      if (!stale) {
        detailLinks.value = next
      }
    } catch (error) {
      if (!stale) {
        onError(error)
      }
    }
  })

  const { selected, pageChecked, select, selectAll, clearSelection } =
    useBookmarkSelection({ ids, rows })
  /**
   * Localized labels for active constraints.
   */
  const activeLabels = computed(() =>
    [
      ...(owner.value?.groups ?? [])
        .filter(g => filters.groups.includes(g.id))
        .map(g => g.name),
      ...KINDS.filter(k => filters.kinds.includes(k)).map(k =>
        k === 'text' || k === 'link'
          ? i18n.t(`bookmarks.${k}`)
          : i18n.t(`archive.${k}`),
      ),
      ...STATES.filter(s => s === filters.state).map(s =>
        i18n.t(`bookmarks.${s}`),
      ),
      filters.from,
      filters.to,
    ].filter(Boolean),
  )

  /**
   * @returns Account whose download receipts are currently visible.
   */
  function getLibraryViewerId() {
    return owner.value?.viewerId
  }

  /**
   * @returns Current status filter used to decide whether receipts affect membership.
   */
  function getLibraryFilterState() {
    return filters.state
  }

  /**
   * Set a sidebar dimension without resetting active date and text constraints.
   */
  function filterBy(state: string, group?: string) {
    filters.state = state
    filters.groups = group ? [group] : []
  }

  /**
   * Replace both local calendar bounds without changing other filters.
   * @param from - Inclusive start date or an empty string.
   * @param to - Inclusive end date or an empty string.
   */
  function setDateRange(from: string, to: string) {
    filters.from = from
    filters.to = to
  }

  /**
   * Restore the unfiltered collection in first-seen order.
   */
  function reset() {
    search.value = ''
    Object.assign(filters, createFilters())
  }

  /**
   * Translate the all-states menu entry to an unrestricted query.
   */
  function setState(state: string) {
    filters.state = state === 'all' ? '' : state
  }

  /**
   * Toggle one filter without modifying other dimensions.
   */
  function toggleFilter(key: 'groups' | 'kinds', value: string) {
    filters[key] = toggleValue(filters[key], value)
  }

  watch(search, (value, _, cleanup) => {
    const timer = setTimeout(() => {
      filters.query = value
    }, 200)

    cleanup(() => clearTimeout(timer))
  })

  // Clear the previous batch as soon as typing starts, before the debounced query runs.
  watch([search, filters], () => {
    page.value = 0

    if (selected.value.size) {
      selected.value = new Set()
      toast.info(i18n.t('bookmarks.cleared'))
    }
  })

  watch(
    [owner, filters, queryCounts],
    async ([account], _, cleanup) => {
      isQueryReady.value = false

      if (!account) {
        return
      }

      const controller = new AbortController()

      cleanup(() => controller.abort())

      try {
        const result = await queryLibrary(
          account,
          structuredClone(toRaw(filters)),
          savedCounts.value,
          controller.signal,
        )

        if (controller.signal.aborted) {
          return
        }

        ids.value = result.ids
        counts.value = result.counts
        isQueryReady.value = true

        // Remote edits and download progress can remove matches without a filter change.
        if (selected.value.size) {
          const retained = result.ids.filter(id => selected.value.has(id))

          if (retained.length !== selected.value.size) {
            selected.value = new Set(retained)
          }
        }

        page.value = Math.min(
          page.value,
          Math.max(0, Math.ceil(result.ids.length / BOOKMARK_PAGE_SIZE) - 1),
        )
      } catch (error_) {
        if (!controller.signal.aborted) {
          onError(error_)
        }
      }
    },
    { deep: true },
  )

  watch([ids, page], async (_, __, cleanup) => {
    const account = owner.value

    if (!account) {
      return
    }

    let active = true

    cleanup(() => {
      active = false
    })

    try {
      const current = await readRows(
        account,
        ids.value.slice(
          page.value * BOOKMARK_PAGE_SIZE,
          page.value * BOOKMARK_PAGE_SIZE + BOOKMARK_PAGE_SIZE,
        ),
      )

      if (active && owner.value === account) {
        rows.value = current

        if (detail.value) {
          detail.value = current.find(row => row.id === detail.value?.id)
        }
      }
    } catch (error_) {
      if (active && owner.value === account && !isCollecting()) {
        onError(error_)
      }
    }
  })

  return {
    selected,
    pageChecked,
    select,
    selectAll,
    clearSelection,
    owner,
    filters,
    search,
    ids,
    isQueryReady,
    counts,
    page,
    rows,
    detail,
    links,
    setSavePreview,
    savedCounts,
    updateLinks,
    activeLabels,
    filterBy,
    setDateRange,
    reset,
    setState,
    toggleFilter,
  }
}
