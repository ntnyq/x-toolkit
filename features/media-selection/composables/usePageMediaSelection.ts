import { groupBy, isUndefined } from '@ntnyq/utils'
import { MAX_DOWNLOAD_BATCH_SIZE } from '~/features/downloads/constants'
import {
  createMediaSelectionRows,
  createSelectedDownloadRequests,
  getChoiceKey,
  setMediaChecked,
} from '../utils/selection'
import type { MaybeRefOrGetter } from 'vue'
import type { MediaPost, QualityPreference } from '~/types/video'
import type { ReplayRendition } from '~/utils/replay/playlist'
import type {
  MediaSelectionRow,
  MediaSelectionScope,
  MediaSelectionState,
} from '../types'

/**
 * Reactive inputs for selection shared across the visible posts.
 */
interface UsePageMediaSelectionOptions {
  /**
   * Initial exclusions, applied once so manual reselection persists.
   */
  completedMedia?: number[]
  /**
   * Posts currently visible in the popup or content panel.
   */
  posts: MaybeRefOrGetter<MediaPost[]>
  /**
   * Default quality used until a row is manually changed.
   */
  quality: MaybeRefOrGetter<QualityPreference>
  /**
   * Resolved HLS renditions for the visible posts.
   * @default new Map()
   */
  choices?: MaybeRefOrGetter<ReadonlyMap<string, ReplayRendition[]>>
}

/**
 * Counts selectable and checked rows for a post or the whole page.
 *
 * @param rows - Media rows in the selection scope.
 * @returns Counts and a mixed checkbox state for partial selections.
 */
function summarize(rows: MediaSelectionRow[]) {
  let downloadableCount = 0
  let selectedCount = 0

  for (const row of rows) {
    if (row.canDownload) {
      downloadableCount++
    }

    if (row.checked) {
      selectedCount++
    }
  }

  const checked =
    selectedCount > 0 && selectedCount !== downloadableCount
      ? ('indeterminate' as const)
      : selectedCount > 0

  return {
    downloadableCount,
    selectedCount,
    checked,
  }
}

/**
 * Shares per-media quality and selection state between page and post actions.
 *
 * @param options - Reactive inputs shared by the selection controls.
 * @param options.completedMedia - One-based positions excluded on initial selection.
 * @param options.posts - Posts visible in the current view.
 * @param options.quality - Preferred quality for rows without a manual choice.
 * @param options.choices - Resolved HLS renditions keyed by video identity.
 * @returns Derived selection summaries and explicit selection/download actions.
 */
export function usePageMediaSelection({
  posts,
  quality,
  choices,
  completedMedia,
}: UsePageMediaSelectionOptions) {
  const selection = shallowRef<MediaSelectionState>({
    variantUrlByKey: {},
    excludedKeys:
      completedMedia?.map(index => `${toValue(posts)[0]?.id}:${index}`) ?? [],
  })
  const isSingleItem = computed(() => {
    const visiblePosts = toValue(posts)

    return visiblePosts.length === 1 && visiblePosts[0]?.media.length === 1
  })
  const rows = computed(() =>
    createMediaSelectionRows(
      toValue(posts),
      toValue(quality),
      // The single-item action must work even if the user unchecked it in
      // the full list. Preserve batch exclusions for when they return.
      isSingleItem.value
        ? { ...selection.value, excludedKeys: [] }
        : selection.value,
      toValue(choices),
    ),
  )
  const groups = computed(() => {
    const byPost = groupBy(rows.value, row => row.post.id)

    return toValue(posts).map(post => {
      const items = byPost[post.id] ?? []

      return {
        post,
        rows: items,
        ...summarize(items),
      }
    })
  })
  const summary = computed(() => summarize(rows.value))
  const downloadableCount = computed(() => summary.value.downloadableCount)
  const selectedCount = computed(() => summary.value.selectedCount)
  const checked = computed(() => summary.value.checked)
  const onlySelectedRow = computed(() =>
    selectedCount.value === 1 ? rows.value.find(row => row.checked) : undefined,
  )
  const isOverLimit = computed(
    () => selectedCount.value > MAX_DOWNLOAD_BATCH_SIZE,
  )

  /**
   * Saves a per-media quality choice used by both post and page actions.
   *
   * @param key - Composite post and media identity of the changed row.
   * @param url - Selected MP4 URL or HLS rendition key belonging to that row.
   */
  function setVariantUrl(key: string, url: string) {
    if (
      !rows.value.some(
        row =>
          row.key === key
          && row.variants.some(variant => getChoiceKey(variant) === url),
      )
    ) {
      return
    }

    selection.value = {
      ...selection.value,
      variantUrlByKey: { ...selection.value.variantUrlByKey, [key]: url },
    }
  }

  /**
   * Updates a single row without affecting the other post selections.
   *
   * @param key - Composite post and media identity of the changed row.
   * @param checked - Whether the row belongs to the batch.
   */
  function setRowChecked(key: string, checked: boolean) {
    selection.value = setMediaChecked(selection.value, [key], checked)
  }

  /**
   * Changes every visible downloadable row, optionally limited to one post.
   *
   * @param checked - Whether matching rows should be selected.
   * @param postId - Optional post whose rows should change.
   */
  function setAllChecked(checked: boolean, postId?: string) {
    const keys = rows.value
      .filter(
        row =>
          row.canDownload && (isUndefined(postId) || row.post.id === postId),
      )
      .map(row => row.key)

    selection.value = setMediaChecked(selection.value, keys, checked)
  }

  /**
   * Resolves the shared selection into an untruncated download request list.
   *
   * @param scope - Optional post, media or cover target.
   * @returns Selected requests, including all rows when the page exceeds the limit.
   */
  function createRequests(scope?: MediaSelectionScope) {
    return createSelectedDownloadRequests(rows.value, scope)
  }

  return {
    groups,
    rows,
    isSingleItem,
    onlySelectedRow,
    selectedCount,
    downloadableCount,
    checked,
    isOverLimit,
    setVariantUrl,
    setRowChecked,
    setAllChecked,
    createRequests,
  }
}
