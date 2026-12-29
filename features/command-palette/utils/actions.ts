import * as v from 'valibot'
import { browser } from '#imports'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import type { Section } from '~/features/preferences'
import type { VISIBILITY_MESSAGES } from '~/features/visibility/constants/checks'

/**
 * Require a positive acknowledgment before closing the dialog.
 * @param request - Validated again by the background message handler.
 */
export async function openPage(
  request:
    | {
        type: 'open-settings'
        section?:
          | Section['id']
          | 'changelog'
          | 'interface-cleanup/statistics'
          | 'relationships/activity'
          | 'support'
      }
    | { type: 'open-profile-note'; author: string },
) {
  v.parse(AcknowledgementSchema, await browser.runtime.sendMessage(request))
}

/**
 * Open a tool whose background handler returns a boolean acknowledgment.
 * @param type - Tool supported by both the content script and the popup.
 * @param filter - Optional bookmark author and current viewer.
 * @param filter.author - Exact handle used to filter the bookmark library.
 * @param filter.viewerId - Account whose saved bookmarks should be shown.
 */
export async function openTool(
  type: typeof VISIBILITY_MESSAGES.open | 'open-bookmarks',
  filter?: { author: string; viewerId?: string },
) {
  v.parse(
    v.literal(true),
    await browser.runtime.sendMessage({ type, ...filter }),
  )
}
