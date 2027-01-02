import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue'
import { browser } from '#imports'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import {
  CIRCLE_INTERACTION_KINDS,
  DEFAULT_CIRCLE_PARTICIPANT_LIMIT,
} from '~/schemas/interaction-circle/model'
import { clearAvatars } from '../utils/avatars'
import { useCircleDates } from './useCircleDates'
import { useCirclePolling } from './useCirclePolling'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type { Viewer } from '~/schemas/shared/viewer'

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
  const { today, earliestDay, start, end, period, range, dates, updateDay } =
    useCircleDates()
  const limit = shallowRef<NonNullable<CircleQuery['limit']>>(
    DEFAULT_CIRCLE_PARTICIPANT_LIMIT,
  )
  const excluded = ref(new Set<string>())
  const excludedIds = computed(() => Array.from(excluded.value))
  const direction = shallowRef<CircleQuery['direction']>()
  const kinds = shallowRef([...CIRCLE_INTERACTION_KINDS])
  const { activeRunId, result, hasQueryError, reconnect } = useCirclePolling({
    getOwnerId: () => viewerId.value,
    getQuery() {
      const ownerId = viewerId.value
      const interval = range.value

      if (!ownerId || !interval) {
        return
      }

      return {
        ownerId,
        range: interval,
        kinds: kinds.value,
        direction: direction.value,
        limit: limit.value,
        excludedIds: excludedIds.value,
      }
    },
    avatars,
  })
  const actionError = shallowRef<'circle.busy' | 'errors.actionFailed'>()

  // A successful poll clears transport errors independently of command failures.
  const requestError = computed(
    () =>
      actionError.value
      ?? (hasQueryError.value ? 'errors.actionFailed' : undefined),
  )
  const isPending = shallowRef(false)

  // Refresh the verified tab list without starting any X navigation.
  async function refresh() {
    updateDay()
    isPending.value = true
    actionError.value = undefined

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

      reconnect()
    } catch {
      actionError.value = 'errors.actionFailed'
    } finally {
      isPending.value = false
    }
  }

  watch(
    viewerId,
    () => {
      activeRunId.value = undefined
      result.value = undefined
      clearAvatars(avatars)
      excluded.value.clear()
    },
    { flush: 'sync' },
  )

  /**
   * Send the action against the currently verified account and date range.
   * @param action - Explicit user choice in the task toolbar.
   */
  async function executeCircleAction(action: 'start' | 'cancel' | 'clear') {
    if (action === 'start') {
      updateDay()
    }

    const viewer = account.value

    if (
      !viewer
      || isPending.value
      || (action === 'start' && (!range.value || activeRunId.value))
      || (action === 'cancel' && !activeRunId.value)
    ) {
      return
    }

    const { handle, viewerId: ownerId } = viewer
    const type = CIRCLE_MESSAGES[action]
    const command =
      action === 'start'
        ? { type, viewer: { handle, viewerId: ownerId }, range: range.value }
        : action === 'cancel'
          ? { type, runId: activeRunId.value }
          : { type, ownerId }

    isPending.value = true
    actionError.value = undefined

    try {
      const response = await browser.runtime.sendMessage(command)

      if (viewerId.value !== ownerId) {
        return
      }

      // Another page may have stopped this exact run while the command was pending.
      if (
        action === 'cancel'
        && response?.error === 'missing'
        && 'runId' in command
        && command.runId === activeRunId.value
      ) {
        activeRunId.value = undefined
        result.value = undefined
        reconnect()

        return
      }

      if (response?.ok) {
        result.value = undefined
        activeRunId.value = action === 'start' ? response.runId : undefined
      }

      if (!response?.ok) {
        actionError.value =
          response?.error === 'busy' ? 'circle.busy' : 'errors.actionFailed'
      }

      if (response?.ok && action === 'clear') {
        await refresh()
      } else {
        reconnect()
      }
    } catch {
      actionError.value = 'errors.actionFailed'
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
    today,
    activeRunId,
    start,
    end,
    range,
    dates,
    direction,
    kinds,
    result,
    requestError,
    isPending,
    executeCircleAction,
  }
}
