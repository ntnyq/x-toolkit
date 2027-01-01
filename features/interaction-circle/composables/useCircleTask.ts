import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'
import { browser } from '#imports'
import { formatDay } from '~/features/browsing-history/utils/filters'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import {
  CIRCLE_INTERACTION_KINDS,
  CIRCLE_RETENTION_DAYS,
  DEFAULT_CIRCLE_PARTICIPANT_LIMIT,
} from '~/schemas/interaction-circle/model'
import { getCircleRange } from '../utils/aggregate'
import { clearAvatars } from '../utils/avatars'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type { Viewer } from '~/schemas/shared/viewer'
import type { CircleResult } from '../types'

/**
 * Read local rankings independently of explicit background collection.
 * @returns Account selection, calendar filters, current result and task controls.
 */
export function useCircleTask() {
  // The preview unmounts while a filter query is pending.
  const avatars = new Map<string, ImageBitmap>()

  onScopeDispose(() => clearAvatars(avatars))
  const accounts = shallowRef<(Viewer & { connected: boolean })[]>([])
  const viewerId = shallowRef('')
  const account = computed(() =>
    accounts.value.find(item => item.viewerId === viewerId.value),
  )
  const earliestDay = formatDay(Date.now(), 1 - CIRCLE_RETENTION_DAYS)
  const limit = shallowRef<NonNullable<CircleQuery['limit']>>(
    DEFAULT_CIRCLE_PARTICIPANT_LIMIT,
  )
  const excluded = ref(new Set<string>())
  const excludedIds = computed(() => Array.from(excluded.value))
  const period = shallowRef<1 | 7 | 30 | 0>(7)
  const start = shallowRef(formatDay(Date.now(), -6))
  const end = shallowRef(formatDay())
  const direction = shallowRef<CircleQuery['direction']>()
  const kinds = shallowRef([...CIRCLE_INTERACTION_KINDS])
  const result = shallowRef<CircleResult>()
  const requestError = shallowRef<'circle.busy' | 'errors.actionFailed'>()
  const isPending = shallowRef(false)
  const revision = shallowRef(0)
  const range = computed(() => {
    try {
      if (period.value) {
        return getCircleRange(period.value)
      }

      if (start.value >= earliestDay && end.value <= formatDay()) {
        return getCircleRange({ start: start.value, end: end.value })
      }
    } catch {
      // Native date fields can be incomplete during keyboard editing.
    }
  })
  const dates = computed(() =>
    range.value
      ? [formatDay(range.value.startMs), formatDay(range.value.endMs - 1)].join(
          ' – ',
        )
      : '',
  )

  // Refresh the verified tab list without starting any X navigation.
  async function refresh() {
    isPending.value = true
    requestError.value = undefined

    try {
      const reply = await browser.runtime.sendMessage({
        type: CIRCLE_MESSAGES.accounts,
      })

      if (!reply?.ok) {
        throw new Error('Accounts unavailable')
      }

      accounts.value = reply.accounts
      const connected = accounts.value.filter(item => item.connected)

      if (!account.value) {
        viewerId.value =
          (connected.length === 1
            ? connected[0]
            : accounts.value.length === 1
              ? accounts.value[0]
              : undefined
          )?.viewerId ?? ''
      }

      revision.value++
    } catch {
      requestError.value = 'errors.actionFailed'
    } finally {
      isPending.value = false
    }
  }

  watch(viewerId, () => {
    clearAvatars(avatars)
    excluded.value.clear()
  })
  watch(
    [viewerId, range, direction, kinds, revision, limit, excludedIds],
    ([ownerId, interval, filter, selected], _, onCleanup) => {
      let isStale = false
      let timer: ReturnType<typeof setTimeout>

      onCleanup(() => {
        isStale = true
        clearTimeout(timer)
      })
      result.value = undefined

      if (!ownerId || !interval) {
        return
      }

      const query: CircleQuery = {
        ownerId,
        range: interval,
        kinds: selected,
        direction: filter,
        limit: limit.value,
        excludedIds: excludedIds.value,
      }

      // Schedule the next poll only after this account's last query settles.
      async function read(isPolling = false) {
        try {
          const reply = await browser.runtime.sendMessage(
            isPolling
              ? { type: CIRCLE_MESSAGES.progress, ownerId: query.ownerId }
              : {
                  type: CIRCLE_MESSAGES.query,
                  ...query,
                },
          )

          if (isStale) {
            return
          }

          if (!reply?.ok) {
            throw new Error('Query failed')
          }

          if (isPolling && !reply.activeRunId) {
            await read()

            return
          }

          if (reply.hasFailed) {
            requestError.value = 'errors.actionFailed'
          }

          if (reply.activeRunId || !reply.ranking?.length) {
            clearAvatars(avatars)
          }

          result.value = reply

          if (reply.activeRunId) {
            timer = setTimeout(() => read(true), 1500)
          }
        } catch {
          if (!isStale) {
            requestError.value = 'errors.actionFailed'
          }
        }
      }

      read()
    },
  )

  async function run(action: 'start' | 'cancel' | 'clear') {
    const viewer = account.value

    if (!viewer || isPending.value) {
      return
    }

    const { handle, viewerId: ownerId } = viewer
    const type = CIRCLE_MESSAGES[action]
    const command =
      action === 'start'
        ? { type, viewer: { handle, viewerId: ownerId }, range: range.value }
        : action === 'cancel'
          ? { type, runId: result.value?.activeRunId }
          : { type, ownerId }

    isPending.value = true
    requestError.value = undefined

    try {
      const response = await browser.runtime.sendMessage(command)

      if (!response?.ok) {
        requestError.value =
          response?.error === 'busy' ? 'circle.busy' : 'errors.actionFailed'
      }

      if (response?.ok && action === 'clear') {
        await refresh()
      } else {
        revision.value++
      }
    } catch {
      requestError.value = 'errors.actionFailed'
    } finally {
      isPending.value = false
    }
  }

  onMounted(() => {
    return refresh()
  })

  return {
    account,
    avatars,
    accounts,
    viewerId,
    refresh,
    period,
    limit,
    excluded,
    earliestDay,
    start,
    end,
    range,
    dates,
    direction,
    kinds,
    result,
    requestError,
    isPending,
    run,
  }
}
