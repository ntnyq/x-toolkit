import { useDebounceFn, useDocumentVisibility } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { downloadRecords } from '~/features/downloads/utils/downloadRecords'
import {
  HISTORY_CHANGES,
  HISTORY_RESULTS,
} from '~/schemas/browsing-history/changes'
import { PageSchema } from '~/schemas/browsing-history/messages'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { LinkedTaskSchema } from '~/schemas/browsing-history/model'
import { AuthorSchema } from '~/schemas/shared/identity'
import { isPostId } from '~/utils/video/identity'
import { changeHistory, requestHistory } from '../utils/client'
import { getDownloadedPostIds } from '../utils/downloadLinks'
import { useHistoryAccounts } from './useHistoryAccounts'
import type {
  Visit,
  VisitFilters,
  VisitRange,
} from '~/schemas/browsing-history/model'

/**
 * Controls how a visit query updates the visible timeline.
 */
interface LoadVisitsOptions {
  /**
   * Continue from the current cursor and keep existing rows.
   * @default false
   */
  append?: boolean
  /**
   * Fetch enough pages to replace the previously loaded rows.
   * @default false
   */
  retainLoadedCount?: boolean
}

/**
 * Owns pagination, account changes and the timeline's event-driven refresh policy.
 */
export function useBrowsingHistory() {
  const { t } = i18n
  const {
    preferences,
    viewerId,
    account,
    accounts,
    isReady,
    hasError,
    refresh,
  } = useHistoryAccounts()
  // A numeric fragment targets one post. A leading @ selects an exact author.
  const filter = location.hash.slice(1)
  const postId = isPostId(filter) ? filter : undefined
  const isAuthorFilter =
    filter.startsWith('@') && v.is(AuthorSchema, filter.slice(1))
  const filters = shallowRef<VisitFilters>({
    postId,
    query: postId ?? (isAuthorFilter ? filter : ''),
    kind: '',
    behavior: '',
  })
  const hasActiveFilters = computed(() =>
    Object.values(filters.value).some(Boolean),
  )
  const page = shallowRef<v.InferOutput<typeof PageSchema>>()
  const requestError = shallowRef('')
  const isLoadingVisits = shallowRef(false)
  const hasNewVisits = shallowRef(false)
  const actionError = shallowRef('')
  const removal = shallowRef<{ range: VisitRange; expected: number }>()
  let version = 0

  const visibility = useDocumentVisibility()
  let isDisposed = false

  /**
   * Ignore late responses when the viewer or filters change.
   * @param options - Pagination and refresh behavior.
   */
  async function loadVisits(options: LoadVisitsOptions = {}) {
    const { append = false, retainLoadedCount = false } = options
    const id = viewerId.value

    if (isDisposed || !id || !preferences.value) {
      return
    }

    const generation = ++version

    isLoadingVisits.value = true
    const previous = append ? page.value : undefined

    try {
      // Keep the existing rows mounted until every previously loaded page is ready.
      const count = retainLoadedCount ? (page.value?.visits.length ?? 0) : 0
      const visits = previous ? [...previous.visits] : []
      let cursor = previous?.cursor
      let result: v.InferOutput<typeof PageSchema>

      do {
        result = await requestHistory(
          {
            type: HISTORY_MESSAGES.query,
            viewerId: id,
            filters: filters.value,
            cursor,
          },
          PageSchema,
        )

        if (generation !== version) {
          return
        }

        visits.push(...result.visits)
        cursor = result.cursor
      } while (cursor && visits.length < count)

      page.value = { ...result, visits }
      requestError.value = ''

      if (!append) {
        hasNewVisits.value = false
      }
    } catch {
      if (generation === version) {
        requestError.value = t('archive.storage')
      }
    } finally {
      if (generation === version) {
        isLoadingVisits.value = false
      }
    }
  }

  /**
   * Clear the post deep link and return to the unfiltered timeline.
   */
  function resetFiltersAndScrollToTop() {
    filters.value = { query: '', kind: '', behavior: '' }
    history.replaceState(null, '', location.pathname + location.search)
    window.scrollTo(0, 0)
  }

  /**
   * Toggle recording for the current viewer and reload their preferences.
   */
  async function toggleRecordingPaused() {
    const prefs = preferences.value

    if (!prefs) {
      return
    }

    try {
      await changeHistory({
        type: HISTORY_MESSAGES.save,
        preferences: { ...prefs, paused: !prefs.paused },
      })
      await refresh()
    } catch {
      requestError.value = t('settings.saveFailed')
    }
  }

  /**
   * Count matching visits before requesting confirmation.
   * @param visit - Selected post and day.
   * @param options - Scope of the deletion preview.
   * @param options.allDays - Include all dates for the post instead of only the selected day.
   */
  async function prepareRemoval(
    visit: Visit,
    { allDays }: { allDays: boolean },
  ) {
    const range = allDays
      ? { postId: visit.postId }
      : { postId: visit.postId, from: visit.day, to: visit.day }

    try {
      const expected = await requestHistory(
        { type: HISTORY_MESSAGES.count, viewerId: visit.viewerId, range },
        v.number(),
      )

      if (visit.viewerId === viewerId.value) {
        removal.value = { range, expected }
      }
    } catch {
      requestError.value = t('archive.storage')
    }
  }

  async function remove() {
    if (!removal.value) {
      return
    }

    try {
      await changeHistory({
        type: HISTORY_MESSAGES.delete,
        viewerId: viewerId.value,
        ...removal.value,
      })
      removal.value = undefined
      await loadVisits()
    } catch {
      requestError.value = t('errors.actionFailed')
    }
  }

  /**
   * Open a post or locate the original position in its timeline.
   * @param visit - Selected account and post.
   * @param options - Navigation behavior.
   * @param options.locate - Restore the timeline position instead of opening the post.
   */
  async function openVisit(
    visit: Visit,
    { locate = false }: { locate?: boolean } = {},
  ) {
    actionError.value = ''

    try {
      const reply = await requestHistory(
        {
          type: locate ? HISTORY_MESSAGES.locate : HISTORY_MESSAGES.select,
          viewerId: visit.viewerId,
          day: visit.day,
          source: locate ? visit.source : undefined,
          postId: visit.postId,
        },
        v.picklist(Object.values(HISTORY_RESULTS)),
      )

      if (
        visit.viewerId !== viewerId.value
        || reply === HISTORY_RESULTS.opened
      ) {
        return
      }

      actionError.value = t(
        reply === HISTORY_RESULTS.cancel
          ? 'browsingHistory.unknown'
          : reply === HISTORY_RESULTS.disconnected
            ? 'page.disconnected'
            : `browsingHistory.${reply}`,
      )
    } catch {
      actionError.value = t('errors.actionFailed')
    }
  }

  watch(
    viewerId,
    () => {
      version++
      page.value = undefined
      removal.value = undefined
      requestError.value = actionError.value = ''
      resetFiltersAndScrollToTop()
    },
    { flush: 'sync' },
  )
  watch(
    () => preferences.value?.revision,
    () => {
      return loadVisits()
    },
    { immediate: true },
  )
  watch(filters, (current, old, onCleanup) => {
    if (isAuthorFilter && location.hash && current.query !== filter) {
      history.replaceState(null, '', location.pathname + location.search)
    }

    if (current.postId && current.query !== current.postId) {
      filters.value = { ...current, postId: undefined }
      history.replaceState(null, '', location.pathname + location.search)

      return
    }

    version++
    const timer = window.setTimeout(
      () => loadVisits(),
      filters.value.query === old.query ? 0 : 200,
    )

    onCleanup(() => window.clearTimeout(timer))
  })
  // Coalesce queue notifications while keeping a one-second upper bound.
  const scheduleRefresh = useDebounceFn(refreshTasks, 150, { maxWait: 1000 })
  let isRefreshing = false
  let isDirty = false

  async function refreshTasks() {
    if (
      isDisposed
      || visibility.value !== 'visible'
      || !page.value
      || !viewerId.value
    ) {
      return
    }

    if (isRefreshing || isLoadingVisits.value) {
      isDirty = true

      return
    }

    const generation = version
    const previous = page.value

    isRefreshing = true
    isDirty = false

    try {
      const tasks = await requestHistory(
        { type: HISTORY_MESSAGES.tasks, viewerId: viewerId.value },
        v.array(LinkedTaskSchema),
      )

      if (generation !== version) {
        return
      }

      if (filters.value.behavior === 'downloaded') {
        const before = getDownloadedPostIds(previous.tasks)
        const after = getDownloadedPostIds(tasks)

        if (
          before.size !== after.size
          || [...before].some(id => !after.has(id))
        ) {
          await loadVisits({ retainLoadedCount: true })

          return
        }
      }

      page.value = { ...previous, tasks }
    } catch {
      if (generation === version) {
        requestError.value = t('archive.storage')
      }
    } finally {
      isRefreshing = false

      if (isDirty) {
        scheduleRefresh()
      }
    }
  }

  watch(isLoadingVisits, value => {
    if (!value && isDirty) {
      scheduleRefresh()
    }
  })
  watch(visibility, value => {
    if (value === 'visible') {
      scheduleRefresh()
    }
  })
  watch(
    () =>
      visibility.value === 'visible'
      && page.value?.tasks.some(
        task => task.state === DOWNLOAD_STATES.inProgress,
      ),
    (active, _, onCleanup) => {
      if (active) {
        // Byte counters are transient. Poll only while a linked download is running.
        const timer = window.setInterval(refreshTasks, 1000)

        onCleanup(() => window.clearInterval(timer))
      }
    },
  )
  const refreshVisits = useDebounceFn(() => loadVisits(), 160, {
    maxWait: 1000,
  })
  const listener: Parameters<
    typeof browser.runtime.onMessage.addListener
  >[0] = (message: unknown, sender) => {
    if (
      sender.id !== browser.runtime.id
      || !v.is(
        v.object({
          type: v.literal(HISTORY_MESSAGES.changed),
          viewerId: v.string(),
          change: v.string(),
        }),
        message,
      )
      || message.viewerId !== viewerId.value
    ) {
      return
    }

    if (message.change === HISTORY_CHANGES.links) {
      scheduleRefresh()
    } else if (message.change === HISTORY_CHANGES.error) {
      requestError.value = t('archive.storage')
    } else if (message.change === HISTORY_CHANGES.visit) {
      if (window.scrollY > 20 || hasActiveFilters.value) {
        hasNewVisits.value = true
      } else {
        refreshVisits()
      }
    }
  }
  const stop = downloadRecords.watch(() => scheduleRefresh())

  browser.runtime.onMessage.addListener(listener)
  onScopeDispose(() => {
    isDisposed = true
    version++
    stop()
    browser.runtime.onMessage.removeListener(listener)
  })

  return {
    preferences,
    viewerId,
    account,
    accounts,
    isReady,
    hasError,
    refresh,
    page,
    isLoadingVisits,
    filters,
    hasActiveFilters,
    loadVisits,
    openVisit,
    toggleRecordingPaused,
    resetFiltersAndScrollToTop,
    requestError,
    actionError,
    hasNewVisits,
    removal,
    prepareRemoval,
    remove,
  }
}
