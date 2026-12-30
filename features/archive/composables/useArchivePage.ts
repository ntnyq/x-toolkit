import { ARCHIVE_MESSAGES } from '~/schemas/archive/messageTypes'
import { sendArchiveRequest } from '../utils/client'
import type {
  ArchiveMediaRecord,
  ArchiveTask,
  StoredArchivePost,
} from '~/schemas/archive/model'
import type { ArchiveManifest } from '../types'

/**
 * Live or imported archive inputs and page-level error reporting.
 */
interface UseArchivePageOptions {
  /**
   * Live task if available.
   */
  task?: ArchiveTask
  /**
   * Read-only input opened from disk.
   */
  manifest?: ArchiveManifest
  /**
   * Error handler for the current surface.
   *
   * @param error - Failure encountered while loading an archive page.
   */
  onError: (error: unknown) => void
}

/**
 * Paginates live or imported posts and media, ignoring stale background replies.
 *
 * @param options - Current task or read-only manifest and error callback.
 * @returns Page rows, filters, layout state and actions to reset or show failures.
 */
export function useArchivePage(options: UseArchivePageOptions) {
  const status = shallowRef<ArchiveMediaRecord['status'] | 'allStates'>(
    'allStates',
  )
  const format = shallowRef<ArchiveMediaRecord['format'] | 'allFormats'>(
    'allFormats',
  )
  const tab = shallowRef<'posts' | 'media'>(
    options.manifest || options.task?.scan === 'scanning' ? 'posts' : 'media',
  )
  const view = shallowRef<'grid' | 'list'>(
    options.task?.download === 'pending' ? 'grid' : 'list',
  )
  const offset = shallowRef(0)
  const total = shallowRef(0)
  const isLoading = shallowRef(false)
  const rows = shallowRef<
    { post: StoredArchivePost; item?: ArchiveMediaRecord; url?: string }[]
  >([])
  const pageSize = 50
  const imported = computed(() => {
    const data = options.manifest

    if (!data) {
      return
    }

    const posts = new Map(data.posts.map(post => [post.id, post]))
    const covers = new Map<string, ArchiveMediaRecord>()

    for (const item of data.media) {
      if (!covers.has(item.postId)) {
        covers.set(item.postId, item)
      }
    }

    return {
      data,
      posts,
      covers,
    }
  })
  const filtered = computed(() =>
    imported.value?.data.media.filter(
      item =>
        (status.value === 'allStates' || item.status === status.value)
        && (format.value === 'allFormats' || item.format === format.value),
    ),
  )

  function resetMediaFilters() {
    status.value = 'allStates'
    format.value = 'allFormats'
  }

  function showFailed() {
    tab.value = 'media'
    status.value = 'failed'
    format.value = 'allFormats'
    view.value = 'list'
  }

  watch([status, format, tab, imported], () => {
    offset.value = 0
  })
  watch(
    () => options.task?.scan,
    (scan, previous) => {
      if (scan === 'completed' && previous !== 'completed') {
        tab.value = 'media'
        view.value = 'grid'
      }
    },
  )
  watch(
    () => options.task?.download,
    value => {
      if (value === 'downloading') {
        tab.value = 'media'
        view.value = 'list'
        resetMediaFilters()
      }
    },
  )
  watch(
    [() => options.task?.updated, offset, status, format, tab, imported],
    async (_, __, cleanup) => {
      let isStale = false

      cleanup(() => {
        isStale = true
      })
      const isPostsTab = tab.value === 'posts'
      const start = offset.value
      const end = start + pageSize

      isLoading.value = true

      try {
        const file = imported.value

        if (file) {
          const items = filtered.value ?? []

          total.value = isPostsTab ? file.data.posts.length : items.length
          rows.value = isPostsTab
            ? file.data.posts.slice(start, end).map(post => ({
                post,
                item: file.covers.get(post.id),
              }))
            : items.slice(start, end).flatMap(item => {
                const post = file.posts.get(item.postId)

                return post ? [{ post, item }] : []
              })

          return
        }

        if (!options.task) {
          return
        }

        const page = await sendArchiveRequest({
          type: ARCHIVE_MESSAGES.page,
          id: options.task.id,
          offset: start,
          posts: isPostsTab,
          previews: true,
          status: status.value === 'allStates' ? undefined : status.value,
          format: format.value === 'allFormats' ? undefined : format.value,
        })

        if (isStale) {
          return
        }

        total.value = page.total ?? 0

        // Return to the last nonempty page when a status change shrinks the result set.
        if (start && start >= total.value) {
          offset.value = Math.max(
            0,
            Math.floor((total.value - 1) / pageSize) * pageSize,
          )

          return
        }

        const items = page.items ?? []

        rows.value = (page.posts ?? []).flatMap(post => {
          const media = items.filter(item => item.postId === post.id)

          if (isPostsTab && !media.length) {
            return [{ post }]
          }

          return media.map(item => ({
            post,
            item,
            url: page.previews?.[item.sort],
          }))
        })
      } catch (error) {
        if (!isStale) {
          rows.value = []
          options.onError(error)
        }
      } finally {
        if (!isStale) {
          isLoading.value = false
        }
      }
    },
    { immediate: true },
  )

  return {
    status,
    format,
    tab,
    view,
    offset,
    total,
    rows,
    isLoading,
    pageSize,
    resetMediaFilters,
    showFailed,
  }
}
