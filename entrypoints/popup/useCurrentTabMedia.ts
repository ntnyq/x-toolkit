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
  /**
   * Only a failed message to an identified X tab supports reloading.
   */
  const isDisconnected = computed(
    () => requestErrorKey.value === 'page.disconnected',
  )

  const profile = shallowRef<string>()
  let tabId: number | undefined
  // A reload supersedes any pending reply from the outgoing document.
  let activeRequest: symbol | undefined
  let disposed = false

  // Poll only a connected tab. The initial read and manual retries always scan.
  const { resume, pause } = useIntervalFn(
    () => readMedia(true),
    PAGE_MEDIA_REFRESH_INTERVAL_MS,
    { immediate: false },
  )

  /**
   * Resolve the active tab again after a failed query, then validate its media.
   * @param poll - Allow the content script to reuse its observed snapshot.
   */
  async function readMedia(poll = false) {
    if (disposed || activeRequest) {
      return
    }

    const request = Symbol('media request')

    activeRequest = request

    try {
      if (isUndefined(tabId)) {
        isLoading.value = true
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

        resume()
      }

      const result: unknown = await browser.tabs.sendMessage(tabId, {
        type: CAPTURE_MESSAGES.getPageVideos,
        ...(poll && !isDisconnected.value ? { poll: true } : {}),
      })

      if (disposed || activeRequest !== request) {
        return
      }

      const parsed = v.safeParse(PageMediaSnapshotSchema, result)

      if (!parsed.success) {
        throw new Error('invalid-response')
      }

      snapshot.value = parsed.output
      requestErrorKey.value = undefined
    } catch {
      if (!disposed && activeRequest === request) {
        snapshot.value = { posts: [], captureReady: false }
        requestErrorKey.value = isUndefined(tabId)
          ? 'page.readFailed'
          : 'page.disconnected'
      }
    } finally {
      if (!disposed && activeRequest === request) {
        activeRequest = undefined
        isLoading.value = false
      }
    }
  }

  /**
   * Request a fresh scan even when invoked by a button carrying a click event.
   */
  function refresh() {
    return readMedia()
  }

  /**
   * Suspend polling during reload so the outgoing document cannot answer a new request.
   */
  async function reloadTab() {
    if (
      disposed
      || isUndefined(tabId)
      || !isDisconnected.value
      || isLoading.value
    ) {
      return
    }

    pause()
    activeRequest = undefined
    isLoading.value = true

    try {
      await browser.tabs.reload(tabId)
      await refresh()
    } catch {
      // Keep the disconnected state and allow a retry if the browser rejects reload.
    } finally {
      if (!disposed) {
        isLoading.value = false
        resume()
      }
    }
  }

  onMounted(() => {
    return refresh()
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
