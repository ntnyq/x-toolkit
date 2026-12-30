import { createSharedComposable, useIntervalFn } from '@vueuse/core'
import * as v from 'valibot'
import { computed, onScopeDispose, readonly, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { DOWNLOAD_MESSAGES } from '~/schemas/download/messageTypes'
import {
  ClearDownloadsResponseSchema,
  DownloadActionResponseSchema,
  GetDownloadsResponseSchema,
} from '~/schemas/download/response'
import { localizeDownloadError } from '~/utils/i18n'
import { DOWNLOAD_ACTIONS, DOWNLOAD_REFRESH_INTERVAL_MS } from '../constants'
import { isDownloadStatus } from '../utils/history'
import type {
  ClearDownloadsRequestSchema,
  DownloadActionRequestSchema,
} from '~/schemas/download/action'
import type { DownloadAction, DownloadStatus } from '../types'

/**
 * Shares one polling loop and serializes queue actions across mounted views.
 */
const useSharedQueue = createSharedComposable(() => {
  const downloads = shallowRef<DownloadStatus[]>([])
  const isActionPending = shallowRef(false)
  const progressError = shallowRef('')
  let isDisposed = false
  let isRefreshing = false

  async function refresh() {
    if (isDisposed || isRefreshing) {
      return
    }

    isRefreshing = true

    try {
      const response: unknown = await browser.runtime.sendMessage({
        type: DOWNLOAD_MESSAGES.getDownloads,
      })

      if (isDisposed) {
        return
      }

      const parsed = v.safeParse(GetDownloadsResponseSchema, response)

      if (!parsed.success || !parsed.output.ok) {
        throw new Error('invalid-response')
      }

      downloads.value = parsed.output.downloads.filter(isDownloadStatus)
      progressError.value = ''
    } catch {
      if (!isDisposed) {
        progressError.value = i18n.t('download.progressReadFailed')
      }
    } finally {
      isRefreshing = false
    }
  }

  async function runAction(
    request:
      | v.InferOutput<typeof ClearDownloadsRequestSchema>
      | v.InferOutput<typeof DownloadActionRequestSchema>,
  ) {
    if (isDisposed || isActionPending.value) {
      return
    }

    isActionPending.value = true

    try {
      const response: unknown = await browser.runtime.sendMessage(request)

      const parsed = v.safeParse(
        request.type === DOWNLOAD_MESSAGES.clearDownloads
          ? ClearDownloadsResponseSchema
          : DownloadActionResponseSchema,
        response,
      )

      if (!parsed.success) {
        return {
          error: i18n.t('errors.actionFailed'),
        }
      }

      return {
        error: parsed.output.ok
          ? ''
          : localizeDownloadError(parsed.output.error),
      }
    } catch (error) {
      return {
        error:
          error instanceof Error
            ? error.message
            : i18n.t('errors.actionFailed'),
      }
    } finally {
      await refresh()
      isActionPending.value = false
    }
  }

  refresh()
  useIntervalFn(refresh, DOWNLOAD_REFRESH_INTERVAL_MS)
  onScopeDispose(() => {
    isDisposed = true
  })

  return {
    downloads,
    progressError: readonly(progressError),
    isActionPending: readonly(isActionPending),
    refresh,
    runAction,
  }
})

/**
 * Share polling and the action lock, but keep feedback local to the initiating
 * view.
 *
 * @param getPostIds - Limits the visible queue to these posts when supplied.
 * @returns Filtered progress, action handlers and feedback for this view.
 */
export function useDownloadQueue(getPostIds?: () => string[]) {
  const {
    downloads: snapshot,
    progressError,
    isActionPending,
    refresh,
    runAction,
  } = useSharedQueue()
  const message = shallowRef('')
  const requestError = shallowRef('')
  const postIds = computed(() => getPostIds && new Set(getPostIds()))
  const downloads = computed(() =>
    postIds.value
      ? snapshot.value.filter(item => postIds.value?.has(item.postId))
      : snapshot.value,
  )
  let isDisposed = false
  let actionPostId: string | undefined

  watch(postIds, ids => {
    if (actionPostId && !ids?.has(actionPostId)) {
      actionPostId = undefined
      message.value = ''
      requestError.value = ''
    }
  })
  onScopeDispose(() => {
    isDisposed = true
  })

  async function performAction(downloadId: number, action: DownloadAction) {
    if (isDisposed || isActionPending.value) {
      return
    }

    const postId = downloads.value.find(item => item.id === downloadId)?.postId

    actionPostId = postId
    requestError.value = ''
    message.value = ''
    const result = await runAction({
      type: DOWNLOAD_MESSAGES.downloadAction,
      downloadId,
      action,
    })

    if (isDisposed || !result || actionPostId !== postId) {
      return
    }

    requestError.value = result.error

    if (!result.error) {
      /**
       * Success messages for the action acknowledged by the queue.
       */
      const labels = {
        /**
         * The transfer was cancelled.
         */
        [DOWNLOAD_ACTIONS.cancel]: 'download.cancelled',
        /**
         * The task remains in the queue while paused.
         */
        [DOWNLOAD_ACTIONS.pause]: 'download.paused',
        /**
         * The paused task can continue.
         */
        [DOWNLOAD_ACTIONS.resume]: 'download.resumed',
        /**
         * Another attempt was accepted.
         */
        [DOWNLOAD_ACTIONS.retry]: 'download.retried',
      } as const

      message.value = i18n.t(labels[action])
    }
  }

  async function clearHistory(ids: number[], includeLegacy = false) {
    if (isDisposed || !ids.length || isActionPending.value) {
      return
    }

    requestError.value = ''
    message.value = ''
    const result = await runAction({
      type: DOWNLOAD_MESSAGES.clearDownloads,
      ids,
      ...(includeLegacy ? { includeLegacy: true } : {}),
    })

    if (isDisposed || !result) {
      return
    }

    requestError.value = result.error

    if (!result.error) {
      message.value = i18n.t('history.cleared')
    }
  }

  return {
    downloads,
    progressError,
    isActionPending,
    refresh,
    message,
    requestError,
    performAction,
    clearHistory,
  }
}
