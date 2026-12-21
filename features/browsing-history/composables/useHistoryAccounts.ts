import { useEventListener } from '@vueuse/core'
import * as v from 'valibot'
import { browser } from '#imports'
import { AccountsSchema } from '~/schemas/browsing-history/messages'
import { isPostId } from '~/utils/video/identity'
import { requestHistory } from '../utils/client'

/**
 * Provides account switching without guessing the last logged-in account.
 *
 * @param options - Track visit changes for settings and select the sole connected
 * account when the requested account is absent from local preferences and open tabs.
 * @returns Account selection, preferences, visit revision and refresh state.
 */
export function useHistoryAccounts(options = false) {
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
  const failed = shallowRef(false)
  const ready = shallowRef(false)
  // A visit can update an existing row, so settings must query the stored total.
  const visitRevision = shallowRef(0)
  let version = 0

  async function refresh() {
    const current = ++version

    try {
      const list = await requestHistory(
        { type: 'visits-accounts' },
        AccountsSchema,
      )

      if (current !== version) {
        return
      }

      accounts.value = list
      const connected = list.filter(item => item.connected)

      if (options && !account.value && connected.length === 1) {
        viewerId.value = connected[0]?.viewerId ?? ''
      }

      failed.value = false
    } catch {
      if (current === version) {
        failed.value = true
      }
    } finally {
      if (current === version) {
        ready.value = true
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

    url.hash = options ? 'browsing-history' : ''
    history.replaceState(null, '', url)
  })
  const listener: Parameters<
    typeof browser.runtime.onMessage.addListener
  >[0] = (message: unknown, sender) => {
    if (
      sender.id !== browser.runtime.id
      || !v.is(
        v.object({
          type: v.literal('visits-changed'),
          change: v.picklist(['scope', 'visit']),
          viewerId: v.string(),
        }),
        message,
      )
    ) {
      return
    }

    if (message.change === 'scope') {
      refresh()
    } else if (options && message.viewerId === viewerId.value) {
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
    ready,
    failed,
    refresh,
  }
}
