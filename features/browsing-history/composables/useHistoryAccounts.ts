import { useEventListener } from '@vueuse/core'
import * as v from 'valibot'
import { browser } from '#imports'
import { HISTORY_CHANGES } from '~/schemas/browsing-history/changes'
import { AccountsSchema } from '~/schemas/browsing-history/messages'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { isPostId } from '~/utils/video/identity'
import { requestHistory } from '../utils/client'

/**
 * Account selection behavior for the history settings page.
 */
interface UseHistoryAccountsOptions {
  /**
   * Track visit changes and select the only connected viewer when possible.
   * @default false
   */
  isSettingsPage?: boolean
}

/**
 * Provides account switching without guessing the last logged-in account.
 *
 * @param options - Track visit changes for settings and select the sole connected
 * account when the requested account is absent from local preferences and open tabs.
 * @returns Account selection, preferences, visit revision and refresh state.
 */
export function useHistoryAccounts(options: UseHistoryAccountsOptions = {}) {
  const { isSettingsPage = false } = options
  const initial = new URLSearchParams(location.search).get('viewer') ?? ''
  const viewerId = shallowRef(isPostId(initial) ? initial : '')
  const accounts = shallowRef<v.InferOutput<typeof AccountsSchema>>([])
  const account = computed(() =>
    accounts.value.find(item => item.viewerId === viewerId.value),
  )
  const preferences = computed(() => {
    if (!account.value) {
      return
    }

    const { connected, ...prefs } = account.value

    return prefs
  })
  const hasError = shallowRef(false)
  const isReady = shallowRef(false)
  // A visit can update an existing row, so settings must query the stored total.
  const visitRevision = shallowRef(0)
  let version = 0

  async function refresh() {
    const current = ++version

    try {
      const list = await requestHistory(
        { type: HISTORY_MESSAGES.accounts },
        AccountsSchema,
      )

      if (current !== version) {
        return
      }

      accounts.value = list
      const connected = list.filter(item => item.connected)

      if (isSettingsPage && !account.value && connected.length === 1) {
        viewerId.value = connected[0]?.viewerId ?? ''
      }

      hasError.value = false
    } catch {
      if (current === version) {
        hasError.value = true
      }
    } finally {
      if (current === version) {
        isReady.value = true
      }
    }
  }

  watch(viewerId, id => {
    const url = new URL(location.href)

    if (id) {
      url.searchParams.set('viewer', id)
    } else {
      url.searchParams.delete('viewer')
    }

    url.hash = isSettingsPage ? 'browsing-history' : ''
    history.replaceState(null, '', url)
  })
  const listener: Parameters<
    typeof browser.runtime.onMessage.addListener
  >[0] = (message: unknown, sender) => {
    if (
      sender.id !== browser.runtime.id
      || !v.is(
        v.object({
          type: v.literal(HISTORY_MESSAGES.changed),
          change: v.picklist([HISTORY_CHANGES.scope, HISTORY_CHANGES.visit]),
          viewerId: v.string(),
        }),
        message,
      )
    ) {
      return
    }

    if (message.change === HISTORY_CHANGES.scope) {
      refresh()
    } else if (isSettingsPage && message.viewerId === viewerId.value) {
      visitRevision.value++
    }
  }

  browser.runtime.onMessage.addListener(listener)
  onScopeDispose(() => browser.runtime.onMessage.removeListener(listener))
  useEventListener(window, 'focus', refresh)
  refresh()

  return {
    viewerId,
    account,
    accounts,
    preferences,
    visitRevision,
    isReady,
    hasError,
    refresh,
  }
}
