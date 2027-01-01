import * as v from 'valibot'
import { browser } from '#imports'
import { VISIBILITY_MESSAGES } from '~/features/visibility/constants/checks'
import { CheckSchema } from '~/features/visibility/utils/checks'
import { updateRecovery } from '~/features/visibility/utils/recoveryStorage'
import { extractPostIdFromUrl, isXUrl } from '~/utils/video/identity'
import type { MessageContext } from './context'

/**
 * Bind recovery updates to the original tab and verified post.
 * @param context - Browser message, original sender and response channel.
 * @returns True only when the response channel must remain open.
 */
export function handleVisibility(context: MessageContext) {
  const { type, message, sender, sendResponse } = context
  const popupUrl = browser.runtime.getURL('/popup.html')

  if (type === VISIBILITY_MESSAGES.captureReply) {
    const tab = sender.tab
    const tabId = tab?.id

    if (
      sender.id !== browser.runtime.id
      || sender.frameId !== 0
      || !tab
      || tab.incognito
      || tabId === undefined
      || !isXUrl(sender.url)
    ) {
      return
    }

    const parsed = v.safeParse(
      v.strictObject({
        type: v.literal(VISIBILITY_MESSAGES.captureReply),
        check: CheckSchema,
      }),
      message,
    )

    if (
      !parsed.success
      || parsed.output.check.kind !== 'thread'
      || extractPostIdFromUrl(sender.url) !== parsed.output.check.target
    ) {
      return
    }

    updateRecovery(tab.windowId, {
      check: parsed.output.check,
      tabId,
      at: Date.now(),
    })
      .then(() => sendResponse(true))
      .catch(() => sendResponse(false))

    return true
  }

  if (type === VISIBILITY_MESSAGES.open) {
    const popup = sender.url === popupUrl

    if (
      sender.id !== browser.runtime.id
      || (!popup && (!sender.tab || !isXUrl(sender.url)))
      || !v.is(
        v.strictObject({ type: v.literal(VISIBILITY_MESSAGES.open) }),
        message,
      )
    ) {
      return
    }

    // Only pass a browser-issued tab ID. Profile data stays in the source tab.
    const source = popup
      ? browser.tabs
          .query({ active: true, currentWindow: true })
          .then(([tab]) => (isXUrl(tab?.url) ? tab?.id : undefined))
      : Promise.resolve(sender.tab?.id)

    source
      .then(id =>
        browser.tabs.create({
          url:
            browser.runtime.getURL('/visibility.html')
            + (id === undefined ? '' : `#${id}`),
        }),
      )
      .then(() => sendResponse(true))
      .catch(() => sendResponse(false))

    return true
  }
}
