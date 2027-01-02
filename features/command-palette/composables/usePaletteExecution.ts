import { nextTick, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { canKeepOpen, findBoundCommand } from '../utils/commands'
import { getFailureMessage, getSuccessMessage } from '../utils/feedback'
import { getCommandScope } from '../utils/frequency'
import { findVisibleCommand, hasCommandTargetChanged } from '../utils/selection'
import { getCommandKey } from '../utils/toggles'
import type { Ref } from 'vue'
import type { CommandContext } from '../types'
import type { usePaletteDownloads } from './usePaletteDownloads'
import type { usePaletteSearch } from './usePaletteSearch'

/**
 * Live dialog state and focus operations for direct and interactive commands.
 */
interface UsePaletteExecutionOptions {
  /**
   * Current command bindings and target resolver.
   */
  props: {
    getContext: () => CommandContext
    open: boolean
    bindings: Record<string, string>
  }
  /**
   * Shared lock for keyboard and pointer invocation.
   */
  isRunning: Ref<boolean>
  /**
   * Current search results and frequency recorder.
   */
  search: Pick<
    ReturnType<typeof usePaletteSearch>,
    'palette' | 'record' | 'resolvePalette'
  >
  /**
   * Source context and outstanding confirmation.
   */
  downloads: Pick<
    ReturnType<typeof usePaletteDownloads>,
    | 'initialUrl'
    | 'context'
    | 'withDownload'
    | 'refreshContext'
    | 'duplicateRequests'
    | 'confirmDuplicates'
    | 'downloadMessage'
    | 'requestError'
  >
  /**
   * Dismiss the interactive palette.
   */
  onClose: () => void
  /**
   * Show a failure or confirmation after a direct shortcut.
   */
  onAttention: () => void
  /**
   * Announce completion outside the dialog.
   */
  onFeedback: (message: string) => void
  /**
   * Reopen hidden command settings on retry.
   */
  onManageHidden: () => void
  /**
   * Return focus after commands that keep the palette open.
   */
  focusSearch: () => void
}
/**
 * Revalidate command targets and preserve explicit duplicate confirmation during retry.
 * @param options - Live dialog dependencies.
 * @returns Command handlers and feedback shared with the footer.
 */
export function usePaletteExecution(options: UsePaletteExecutionOptions) {
  const { props, isRunning } = options
  const { palette, record, resolvePalette } = options.search
  const {
    initialUrl,
    context,
    withDownload,
    refreshContext,
    duplicateRequests,
    confirmDuplicates,
    downloadMessage,
    requestError,
  } = options.downloads
  /**
   * Announce an in-place action without closing the active search.
   */
  const completed = shallowRef('')
  /**
   * Preserve the user's execution mode when retrying an in-place action.
   */
  const shouldRetryInPlace = shallowRef(false)

  /**
   * Retain the query for retries after a failed action.
   */
  const failure = shallowRef<{ id: string; message: string }>()
  /**
   * Identify the pending action even if a reactive group changes during execution.
   */
  const runningLabel = shallowRef('')

  /**
   * Announce only commands that still belong to the active route.
   * @param id - Completed command.
   * @param label - Optional localized action name.
   */
  function reportSuccess(id: string, label = '') {
    if (initialUrl !== location.href) {
      return
    }

    const message = getSuccessMessage(id, label, downloadMessage.value)

    if (message) {
      options.onFeedback(message)
    }
  }

  /**
   * Keep the command identifier available for retry.
   * @param id - Failed command.
   */
  function reportFailure(id: string) {
    failure.value = { id, message: getFailureMessage(id, requestError.value) }
  }

  /**
   * Ignore a stale selection after a route or viewer change.
   * @param id - Stable command ID supplied by the selected row.
   * @param event - Original keyboard or pointer activation.
   * @param retrying - Revalidate a failed shortcut even outside the default list.
   * @param keepOpen - Preserve the active query for eligible in-place commands.
   */
  async function execute(
    id: string,
    event: Event,
    retrying = false,
    keepOpen = false,
  ) {
    if (!event.isTrusted || duplicateRequests.value.length) {
      return
    }

    if (initialUrl !== location.href) {
      options.onClose()

      return
    }

    if (isRunning.value) {
      return
    }

    const direct = !props.open
    const fresh = props.getContext()

    if (direct) {
      refreshContext()
    }

    if (!direct && hasCommandTargetChanged(id, context.value, fresh)) {
      options.onClose()

      return
    }

    const action =
      direct || retrying
        ? findBoundCommand(withDownload(fresh), id, props.bindings)
        : findVisibleCommand(resolvePalette(withDownload(fresh)), id)

    if (!action || (retrying && action.id !== id)) {
      if (!direct) {
        failure.value = { id: '', message: i18n.t('commandPalette.stale') }
      }

      return
    }

    // The action can navigate or change the active player before it resolves.
    const scope = getCommandScope(fresh)

    if (direct) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }

    isRunning.value = true
    completed.value = ''
    shouldRetryInPlace.value = keepOpen
    runningLabel.value = action.label
    failure.value = undefined

    try {
      if (
        [
          'reader',
          'card',
          ASSISTANT_MODES.translate,
          ASSISTANT_MODES.summary,
          'reply',
        ].includes(id)
      ) {
        fresh.releaseFocus?.()
      }

      const result = await action.run(event)

      if (id === 'download' && !result) {
        if (!duplicateRequests.value.length) {
          reportFailure(action.id)
        }

        return
      }

      record(getCommandKey(action.id), scope)

      if (
        keepOpen
        && !direct
        && canKeepOpen(action.id)
        && initialUrl === location.href
      ) {
        completed.value = action.label
        refreshContext()
        await nextTick()
        options.focusSearch()
      } else {
        reportSuccess(action.id, action.label)
        options.onClose()
      }
    } catch {
      reportFailure(action.id)
    } finally {
      isRunning.value = false

      if (
        direct
        && (failure.value || duplicateRequests.value.length)
        && initialUrl === location.href
      ) {
        options.onAttention()
      }
    }
  }

  /**
   * Count duplicate downloads only after explicit confirmation succeeds.
   * @param event - User click on the repeat-download button.
   */
  async function repeatDownload(event: MouseEvent) {
    if (
      !event.isTrusted
      || isRunning.value
      || initialUrl !== location.href
      || !props.getContext().post?.media
    ) {
      return
    }

    // The action can navigate or change the active player before it resolves.
    const { scope } = palette.value

    isRunning.value = true
    runningLabel.value = i18n.t('commandPalette.download')
    failure.value = undefined

    try {
      if (await confirmDuplicates()) {
        reportSuccess('download')
        record('download', scope)
        options.onClose()
      } else {
        reportFailure('download')
      }
    } catch {
      reportFailure('download')
    } finally {
      isRunning.value = false
    }
  }

  /**
   * Re-resolve the original direction and its live target on a trusted retry.
   * @param event - User activation of the retry button.
   */
  function retry(event: MouseEvent) {
    const id = failure.value?.id

    if (!event.isTrusted || !id) {
      return
    }

    if (id === 'manageHidden') {
      options.onManageHidden()
    } else if (duplicateRequests.value.length) {
      repeatDownload(event)
    } else {
      execute(id, event, true, shouldRetryInPlace.value)
    }
  }

  return {
    execute,
    repeatDownload,
    retry,
    completed,
    failure,
    runningLabel,
  }
}
