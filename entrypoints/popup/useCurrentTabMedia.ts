import { isUndefined } from '@ntnyq/utils'
import { useIntervalFn } from '@vueuse/core'
import * as v from 'valibot'
import { computed } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { PAGE_MEDIA_REFRESH_INTERVAL_MS } from '~/constants/video'
import { extractProfileHandleFromUrl } from '~/features/archive/utils/sources/pageCapture'
import { CAPTURE_MESSAGES } from '~/schemas/media/messageTypes'
import { PageMediaSnapshotSchema } from '~/schemas/media/snapshot'
import { isXUrl } from '~/utils/video/identity'
import type { PageMediaSnapshot } from '~/types/video'

/**
 * Reads captured media from the active X tab and refreshes the popup snapshot periodically.
 *
 * @returns The current snapshot, connection and error state, and refresh and reload actions.
 */
export function useCurrentTabMedia() {
  const snapshot = shallowRef<PageMediaSnapshot>({
    posts: [],
    captureReady: false,
  })
  const isLoading = shallowRef(true)
  /**
   * Keeps the current connection error available in the active interface language.
   */
  const requestErrorKey = shallowRef<
    'page.disconnected' | 'page.openPostFirst' | 'page.readFailed'
  >()
  /**
   * Localizes the connection error when the error or interface language changes.
   */
  const requestError = computed(() =>
    requestErrorKey.value ? i18n.t(requestErrorKey.value) : '',
  )
  /**
   * The current tab needs an X post rather than a connection retry.
   */
  const isOutsideX = computed(
    () => requestErrorKey.value === 'page.openPostFirst',
  )
  const isDisconnected = shallowRef(false)

  const profile = shallowRef<string>()
  let tabId: number | undefined
  let isRefreshing = false
  let disposed = false

  /**
   * Refreshes the active X tab's captured media while avoiding overlapping requests.
   * Failures update the localized request error and always release the loading state.
   *
   * @returns A promise that settles after the refresh, or immediately when unavailable or busy.
   */
  async function refresh() {
    if (disposed || isUndefined(tabId) || isRefreshing) {
      return
    }

    isRefreshing = true

    try {
      const result: unknown = await browser.tabs.sendMessage(tabId, {
        type: CAPTURE_MESSAGES.getPageVideos,
      })

      if (disposed) {
        return
      }

      const parsed = v.safeParse(PageMediaSnapshotSchema, result)

      if (!parsed.success) {
        throw new Error('invalid-response')
      }

      snapshot.value = parsed.output
      requestErrorKey.value = undefined
      isDisconnected.value = false
    } catch {
      if (disposed) {
        return
      }

      snapshot.value = { posts: [], captureReady: false }
      requestErrorKey.value = 'page.disconnected'
      isDisconnected.value = true
    } finally {
      if (!disposed) {
        isLoading.value = false
      }

      isRefreshing = false
    }
  }

  /**
   * Reloads the selected X tab so Chrome can inject the current content scripts.
   */
  async function reloadTab() {
    if (disposed || isUndefined(tabId) || !isDisconnected.value) {
      return
    }

    isLoading.value = true

    try {
      await browser.tabs.reload(tabId)
      await refresh()
    } catch {
      if (!disposed) {
        isLoading.value = false
      }
    }
  }

  useIntervalFn(() => {
    refresh()
  }, PAGE_MEDIA_REFRESH_INTERVAL_MS)

  onMounted(async () => {
    try {
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      })

      if (disposed) {
        return
      }

      if (!isXUrl(tab?.url) || isUndefined(tab?.id)) {
        requestErrorKey.value = 'page.openPostFirst'

        return
      }

      profile.value = extractProfileHandleFromUrl(tab.url)
      tabId = tab.id
      await refresh()
    } catch {
      if (!disposed) {
        requestErrorKey.value = 'page.readFailed'
      }
    } finally {
      if (!disposed) {
        isLoading.value = false
      }
    }
  })
  onScopeDispose(() => {
    disposed = true
  })

  return {
    snapshot,
    profile,
    isLoading,
    requestError,
    isOutsideX,
    isDisconnected,

    refresh,
    reloadTab,
  }
}
