import { useDebounceFn, useDocumentVisibility } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { downloadRecords } from '~/features/downloads/utils/downloadRecords'
import { PageSchema } from '~/schemas/browsing-history/messages'
import { TaskSchema } from '~/schemas/browsing-history/model'
import { isPostId } from '~/utils/video/identity'
import { changeHistory, requestHistory } from '../utils/client'
import { getDownloadedPostIds } from '../utils/downloadLinks'
import { useHistoryAccounts } from './useHistoryAccounts'
import type {
  Filters,
  Visit,
  VisitRange,
} from '~/schemas/browsing-history/model'

/**
 * Owns pagination, account changes and the timeline's event-driven refresh policy.
 */
export function useBrowsingHistory() {
  const { t } = i18n
  const { preferences, viewerId, account, accounts, ready, failed, refresh } =
    useHistoryAccounts()
  const filters = shallowRef<Filters>({
    postId: isPostId(location.hash.slice(1))
      ? location.hash.slice(1)
      : undefined,
    query: isPostId(location.hash.slice(1)) ? location.hash.slice(1) : '',
    kind: '',
    behavior: '',
  })
  const filtered = computed(() => Object.values(filters.value).some(Boolean))
  const page = shallowRef<v.InferOutput<typeof PageSchema>>()
  const requestError = shallowRef('')
  const pending = shallowRef(false)
  const newVisits = shallowRef(false)
  const actionError = shallowRef('')
  const removal = shallowRef<{ range: VisitRange; expected: number }>()
  let version = 0

  const visibility = useDocumentVisibility()
  let disposed = false

  async function load(append = false, retain = false) {
    const id = viewerId.value

    if (disposed || !id || !preferences.value) {
      return
    }

    const generation = ++version

    pending.value = true
    const previous = append ? page.value : undefined

    try {
      // Keep the existing rows mounted until every previously loaded page is ready.
      const count = retain ? (page.value?.visits.length ?? 0) : 0
      const visits = previous ? [...previous.visits] : []
      let cursor = previous?.cursor
      let result: v.InferOutput<typeof PageSchema>

      do {
        result = await requestHistory(
          {
            type: 'visits-query',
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
        newVisits.value = false
      }
    } catch {
      if (generation === version) {
        requestError.value = t('archive.storage')
      }
    } finally {
      if (generation === version) {
        pending.value = false
      }
    }
  }

  function latest() {
    filters.value = { query: '', kind: '', behavior: '' }
    history.replaceState(null, '', location.pathname + location.search)
    window.scrollTo(0, 0)
  }

  async function pause() {
    const prefs = preferences.value

    if (!prefs) {
      return
    }

    try {
      await changeHistory({
        type: 'visits-save',
        preferences: { ...prefs, paused: !prefs.paused },
      })
      await refresh()
    } catch {
      requestError.value = t('settings.saveFailed')
    }
  }

  async function prepareRemoval(visit: Visit, all: boolean) {
    const range = all
      ? { postId: visit.postId }
      : { postId: visit.postId, from: visit.day, to: visit.day }

    try {
      const expected = await requestHistory(
        { type: 'visits-count', viewerId: visit.viewerId, range },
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
        type: 'visits-delete',
        viewerId: viewerId.value,
        ...removal.value,
      })
      removal.value = undefined
      await load()
    } catch {
      requestError.value = t('errors.actionFailed')
    }
  }

  async function open(visit: Visit, locate = false) {
    actionError.value = ''

    try {
      const reply = await requestHistory(
        {
          type: locate ? 'visits-locate' : 'visits-select',
          viewerId: visit.viewerId,
          day: visit.day,
          source: locate ? visit.source : undefined,
          postId: visit.postId,
        },
        v.picklist(['opened', 'absent', 'cancel', 'pending', 'disconnected']),
      )

      if (visit.viewerId !== viewerId.value || reply === 'opened') {
        return
      }

      actionError.value = t(
        reply === 'cancel'
          ? 'browsingHistory.unknown'
          : reply === 'disconnected'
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
      latest()
    },
    { flush: 'sync' },
  )
  watch(
    () => preferences.value?.revision,
    () => {
      return load()
    },
    { immediate: true },
  )
  watch(filters, (current, old, onCleanup) => {
    if (current.postId && current.query !== current.postId) {
      filters.value = { ...current, postId: undefined }
      history.replaceState(null, '', location.pathname + location.search)

      return
    }

    version++
    const timer = window.setTimeout(
      () => load(),
      filters.value.query === old.query ? 0 : 200,
    )

    onCleanup(() => window.clearTimeout(timer))
  })
  // Coalesce queue notifications while keeping a one-second upper bound.
  const scheduleRefresh = useDebounceFn(refreshTasks, 150, { maxWait: 1000 })
  let refreshing = false
  let dirty = false

  async function refreshTasks() {
    if (
      disposed
      || visibility.value !== 'visible'
      || !page.value
      || !viewerId.value
    ) {
      return
    }

    if (refreshing || pending.value) {
      dirty = true

      return
    }

    const generation = version
    const previous = page.value

    refreshing = true
    dirty = false

    try {
      const tasks = await requestHistory(
        { type: 'visits-tasks', viewerId: viewerId.value },
        v.array(TaskSchema),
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
          await load(false, true)

          return
        }
      }

      page.value = { ...previous, tasks }
    } catch {
      if (generation === version) {
        requestError.value = t('archive.storage')
      }
    } finally {
      refreshing = false

      if (dirty) {
        scheduleRefresh()
      }
    }
  }

  watch(pending, value => {
    if (!value && dirty) {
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
      && page.value?.tasks.some(task => task.state === 'in_progress'),
    (active, _, onCleanup) => {
      if (active) {
        // Byte counters are transient. Poll only while a linked download is running.
        const timer = window.setInterval(refreshTasks, 1000)

        onCleanup(() => window.clearInterval(timer))
      }
    },
  )
  const refreshVisits = useDebounceFn(() => load(), 160, { maxWait: 1000 })
  const listener: Parameters<
    typeof browser.runtime.onMessage.addListener
  >[0] = (message: unknown, sender) => {
    if (
      sender.id !== browser.runtime.id
      || !v.is(
        v.object({
          type: v.literal('visits-changed'),
          viewerId: v.string(),
          change: v.string(),
        }),
        message,
      )
      || message.viewerId !== viewerId.value
    ) {
      return
    }

    if (message.change === 'links') {
      scheduleRefresh()
    } else if (message.change === 'error') {
      requestError.value = t('archive.storage')
    } else if (message.change === 'visit') {
      if (window.scrollY > 20 || filtered.value) {
        newVisits.value = true
      } else {
        refreshVisits()
      }
    }
  }
  const stop = downloadRecords.watch(() => scheduleRefresh())

  browser.runtime.onMessage.addListener(listener)
  onScopeDispose(() => {
    disposed = true
    version++
    stop()
    browser.runtime.onMessage.removeListener(listener)
  })

  return {
    preferences,
    viewerId,
    account,
    accounts,
    ready,
    failed,
    refresh,
    page,
    pending,
    filters,
    filtered,
    load,
    open,
    pause,
    latest,
    requestError,
    actionError,
    newVisits,
    removal,
    prepareRemoval,
    remove,
  }
}
