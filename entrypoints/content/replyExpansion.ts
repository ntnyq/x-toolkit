import { SPAM_LABEL } from '~/features/visibility/constants/checks'
import { extractPostIdFromUrl } from '~/utils/video/identity'

/**
 * Expire unmatched reply expansions even when the request failed.
 */
const REPLY_EXPANSION_TIMEOUT_MS = 30_000

/**
 * Track reply activations within the current document and thread.
 * @param isAutomatic - Whether hidden automatic checks may activate the button.
 * @param getSequence - Last request seen by the capture transport.
 * @returns A reader for the matching expansion boundary, if still valid.
 */
export function observeReplyExpansion(
  isAutomatic: boolean,
  getSequence: () => number,
) {
  // Keep only the thread and request boundary of a manual or automatic expansion.
  let expansion: { target: string; sequence: number; time: number } | undefined

  /**
   * Some X layouts expand on keydown and remove the button before click.
   * Record only trusted activations. The matching cursor confirms the branch.
   *
   * @param event - Pointer click or keyboard activation on the expansion button.
   */
  function onReplyExpansion(event: MouseEvent | KeyboardEvent) {
    if (
      'key' in event
      && (event.repeat
        || event.isComposing
        || event.altKey
        || event.ctrlKey
        || event.metaKey
        || event.shiftKey
        || (event.key !== 'Enter' && event.key !== ' '))
    ) {
      return
    }

    if (
      (!event.isTrusted
        && (!isAutomatic || !document.hidden || event.type !== 'click'))
      || !(event.target instanceof Element)
    ) {
      return
    }

    const target = extractPostIdFromUrl(location.href)
    const button =
      target && event.target.closest('main button, main [role="button"]')
    const label =
      button
      && (button.getAttribute('aria-label') || button.textContent)?.trim()

    if (target && label && SPAM_LABEL.test(label)) {
      expansion = { target, sequence: getSequence(), time: Date.now() }
    }
  }

  window.addEventListener('click', onReplyExpansion, true)
  window.addEventListener('keydown', onReplyExpansion, true)

  return () =>
    expansion
    && expansion.target === extractPostIdFromUrl(location.href)
    && Date.now() - expansion.time < REPLY_EXPANSION_TIMEOUT_MS
      ? expansion.sequence
      : undefined
}
