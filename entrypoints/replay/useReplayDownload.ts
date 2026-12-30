import { isUndefined } from '@ntnyq/utils'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import {
  ReplayFormatError,
  ReplayLimitError,
  ReplayStorageError,
  ReplayUnfinishedError,
} from '~/utils/replay/errors'
import { downloadReplay } from './downloadReplay'
import {
  ReplayCancelledError,
  ReplayFetchError,
  ReplaySaveError,
  ReplaySegmentError,
  ReplayStalledError,
} from './replayErrors'
import type { Ref } from 'vue'
import type { DownloadSaveOptions } from '~/features/downloads'
import type { HlsSource } from '~/schemas/replay/video'
import type {
  ReplayQualityPreference,
  ReplayRendition,
  ReplayRenditionRetry,
} from '~/utils/replay/playlist'
import type { ReplayProgress } from './downloadReplay'

interface UseReplayDownloadOptions {
  /**
   * Playlist source available when the download starts.
   */
  getSource: () => HlsSource | undefined
  /**
   * Quality preference watched to invalidate stale retry choices.
   */
  quality: Readonly<Ref<ReplayQualityPreference>>
  /**
   * File settings once preferences or the queued job have loaded.
   */
  getPreferences: () => DownloadSaveOptions | undefined
  /**
   * Specific HLS rendition selected for a queued download.
   */
  getRendition?: () => ReplayRendition | undefined
}

export function useReplayDownload({
  getSource,
  quality,
  getPreferences,
  getRendition,
}: UseReplayDownloadOptions) {
  let disposed = false
  /**
   * Rendition reported by the latest segment progress update.
   */
  const activeRendition = shallowRef<ReplayRendition>()
  /**
   * Alternative rendition available after a segment failure, including prior failed candidates.
   */
  const renditionRetry = shallowRef<ReplayRenditionRetry>()
  /**
   * Cancellation controller for the current fetch, remux, and save attempt.
   */
  const activeController = shallowRef<AbortController>()
  /**
   * Current transfer phase or terminal state used for status feedback.
   */
  const progress = shallowRef<
    | ReplayProgress
    | {
        phase:
          | typeof DOWNLOAD_STATES.complete
          | typeof DOWNLOAD_STATES.cancelled
      }
  >()
  /**
   * Localized feedback for source lookup, permission, and transfer failures.
   */
  const errorMessage = shallowRef('')

  /**
   * Aborts the active replay download and marks the abort as a user cancellation.
   */
  function cancel() {
    activeController.value?.abort(new ReplayCancelledError())
  }

  /**
   * Requests host permission and downloads the selected replay, with an optional rendition retry.
   *
   * @param event - Trusted click that permits requesting optional host access.
   * @param retry - Validated fallback candidate to try after a segment failure.
   */
  async function run(event?: MouseEvent, retry?: ReplayRenditionRetry) {
    const source = getSource()
    const settings = getPreferences()

    if (
      disposed
      || (event && !event.isTrusted)
      || !source
      || !settings
      || activeController.value
    ) {
      return
    }

    errorMessage.value = ''
    progress.value = undefined
    activeRendition.value = undefined
    renditionRetry.value = undefined

    const downloadController = new AbortController()
    const selected = quality.value

    activeController.value = downloadController

    try {
      // The optional host permission request must run inside a user gesture.
      const permission = {
        origins: [`https://${new URL(source.playlist).hostname}/*`],
      }
      const granted = event
        ? await browser.permissions.request(permission)
        : await browser.permissions.contains(permission)

      downloadController.signal.throwIfAborted()

      if (!granted) {
        errorMessage.value = i18n.t('replay.permissionDenied')

        return
      }

      const saved = await downloadReplay(source, {
        quality: selected,
        filenameTemplate: settings.filenameTemplate,
        saveAs: settings.saveAs,
        directory: settings.directory,
        signal: downloadController.signal,
        retry,
        rendition: getRendition?.(),
        onProgress(state) {
          progress.value = state

          if (state.phase === DOWNLOAD_PHASES.fetching) {
            activeRendition.value = state.rendition
          }
        },
      })

      progress.value = { phase: DOWNLOAD_STATES.complete }

      return saved
    } catch (error) {
      const cause: unknown = downloadController.signal.aborted
        ? downloadController.signal.reason
        : error

      progress.value = undefined

      if (cause instanceof ReplayCancelledError) {
        progress.value = { phase: DOWNLOAD_STATES.cancelled }
      } else if (cause instanceof ReplayFormatError) {
        errorMessage.value = i18n.t('replay.unsupported')
      } else if (cause instanceof ReplayUnfinishedError) {
        errorMessage.value = i18n.t('replay.unfinished')
      } else if (cause instanceof ReplayLimitError) {
        errorMessage.value = i18n.t('replay.limit')
      } else if (cause instanceof ReplayStorageError) {
        errorMessage.value = i18n.t('replay.storage')
      } else if (cause instanceof ReplayStalledError) {
        errorMessage.value = i18n.t('replay.stalled')
      } else if (cause instanceof ReplayFetchError) {
        errorMessage.value = i18n.t('replay.fetchFailed')
      } else if (cause instanceof ReplaySegmentError) {
        errorMessage.value = isUndefined(cause.segment)
          ? i18n.t('replay.unsupported')
          : i18n.t(
              retry && !cause.retry
                ? 'replay.renditionsFailed'
                : 'replay.segmentFailed',
              [cause.segment],
            )

        if (selected === quality.value) {
          renditionRetry.value = cause.retry
        }
      } else if (cause instanceof ReplaySaveError) {
        errorMessage.value = i18n.t('replay.saveFailed')
      } else {
        errorMessage.value = i18n.t('replay.failed')
      }
    } finally {
      activeController.value = undefined
    }
  }

  function startAuthorizedDownload() {
    return run()
  }

  function startReplayDownload(event: MouseEvent) {
    return run(event)
  }

  function retry(event: MouseEvent) {
    if (renditionRetry.value) {
      return run(event, renditionRetry.value)
    }
  }

  watch(
    quality,
    () => {
      if (renditionRetry.value) {
        renditionRetry.value = undefined
        errorMessage.value = ''
        activeRendition.value = undefined
      }
    },
    { flush: 'sync' },
  )
  onScopeDispose(() => {
    disposed = true
    cancel()
  })
  useEventListener(window, 'pagehide', () => {
    cancel()
  })
  const isRunning = computed(() => Boolean(activeController.value))

  return {
    isRunning,
    progress,
    activeRendition,
    renditionRetry,
    errorMessage,
    cancel,
    startReplayDownload,
    startAuthorizedDownload,
    retry,
  }
}
