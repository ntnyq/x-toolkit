import { shallowRef, watch } from 'vue'
import { browser } from '#imports'
import {
  CIRCLE_MESSAGES,
  CIRCLE_QUERY_PORT_PREFIX,
} from '~/schemas/interaction-circle/messageTypes'
import { clearAvatars } from '../utils/avatars'
import type { CircleQuery } from '~/schemas/interaction-circle/messages'
import type { CircleResult } from '../types'

/**
 * Delay between completed progress requests, in milliseconds.
 */
const CIRCLE_PROGRESS_POLL_INTERVAL_MS = 1500
/**
 * Bound retries when the extension worker is unavailable.
 */
const CIRCLE_QUERY_MAX_RETRIES = 3
/**
 * Coalesce filter edits without delaying account switches or progress checks.
 */
const CIRCLE_FILTER_DEBOUNCE_MS = 120
/**
 * Allow date edits to reuse portraits for one minute.
 */
const INVALID_DATE_GRACE_MS = 60000

/**
 * Independent inputs for task progress and ranking queries.
 */
interface UseCirclePollingOptions {
  /**
   * Account whose task may still be running.
   */
  getOwnerId: () => string
  /**
   * Current ranking filters, absent while dates are invalid.
   */
  getQuery: () => CircleQuery | undefined
  /**
   * Cached portraits owned by this preview.
   */
  avatars: Map<string, ImageBitmap>
}

/**
 * Keep the confirmed task identity independent of temporary query failures.
 * @param options - Live task and ranking inputs.
 * @returns Progress, ranking and controls for explicit reconnection.
 */
export function useCirclePolling(options: UseCirclePollingOptions) {
  const { getOwnerId, getQuery, avatars } = options
  // Only a confirmed idle reply, successful stop or account change releases this ID.
  const activeRunId = shallowRef<string>()
  const result = shallowRef<CircleResult>()
  const hasQueryError = shallowRef(false)
  const queryRevision = shallowRef(0)

  /**
   * Restart the query and reset the retry budget after a manual refresh.
   */
  function reconnect() {
    queryRevision.value++
  }

  watch(
    [getOwnerId, getQuery, queryRevision],
    (
      [ownerId, request, revision],
      [previousOwner, previousQuery, previousRevision],
      onCleanup,
    ) => {
      let isStale = false
      let pendingId: string | undefined
      let timer: ReturnType<typeof setTimeout>

      onCleanup(() => {
        isStale = true
        clearTimeout(timer)

        if (pendingId) {
          browser.runtime
            .sendMessage({
              type: CIRCLE_MESSAGES.cancelQuery,
              requestId: pendingId,
            })
            .catch(() => undefined)
        }
      })
      hasQueryError.value = false

      if (!activeRunId.value) {
        result.value = undefined
      }

      if (!request && avatars.size) {
        const expiry = setTimeout(
          () => clearAvatars(avatars),
          INVALID_DATE_GRACE_MS,
        )

        onCleanup(() => clearTimeout(expiry))
      }

      if (!ownerId || (!request && !activeRunId.value)) {
        return
      }

      const query = request

      // Schedule the next poll only after this account's last query settles.
      async function fetchCircleResult(isPolling = false, retry = 0) {
        let port: ReturnType<typeof browser.runtime.connect> | undefined

        try {
          pendingId = isPolling ? undefined : crypto.randomUUID()

          if (pendingId) {
            port = browser.runtime.connect?.({
              name: CIRCLE_QUERY_PORT_PREFIX + pendingId,
            })
          }

          const reply = await browser.runtime.sendMessage(
            isPolling
              ? { type: CIRCLE_MESSAGES.progress, ownerId }
              : {
                  type: CIRCLE_MESSAGES.query,
                  ...query,
                  requestId: pendingId,
                },
          )

          pendingId = undefined

          if (isStale) {
            return
          }

          if (!reply?.ok) {
            throw new Error('Query failed')
          }

          activeRunId.value = reply.activeRunId

          if (isPolling && !reply.activeRunId) {
            result.value = undefined
            hasQueryError.value = false

            if (query) {
              await fetchCircleResult()
            }

            return
          }

          hasQueryError.value = !!reply.hasFailed

          if (reply.activeRunId || !reply.ranking?.length) {
            clearAvatars(avatars)
          }

          result.value = reply

          if (reply.activeRunId) {
            timer = setTimeout(
              () => fetchCircleResult(true),
              CIRCLE_PROGRESS_POLL_INTERVAL_MS,
            )
          }
        } catch {
          pendingId = undefined

          if (isStale) {
            return
          }

          hasQueryError.value = true

          if (retry < CIRCLE_QUERY_MAX_RETRIES) {
            timer = setTimeout(
              () => fetchCircleResult(isPolling, retry + 1),
              CIRCLE_PROGRESS_POLL_INTERVAL_MS * 2 ** retry,
            )
          } else {
            clearAvatars(avatars)
          }
        } finally {
          port?.disconnect()
        }
      }

      if (
        request
        && previousQuery
        && previousOwner === ownerId
        && revision === previousRevision
        && !activeRunId.value
      ) {
        timer = setTimeout(() => fetchCircleResult(), CIRCLE_FILTER_DEBOUNCE_MS)
      } else {
        fetchCircleResult(!request)
      }
    },
  )

  return {
    activeRunId,
    result,
    hasQueryError,
    reconnect,
  }
}
