import * as v from 'valibot'
import { browser } from '#imports'
import { AcknowledgementSchema } from '~/schemas/shared/message'
import type { Section } from '~/features/preferences/sectionOrder'

/**
 * Require a positive acknowledgment before closing the dialog.
 * @param request - Validated again by the background message handler.
 */
export async function openPage(
  request:
    | {
        type: 'open-settings'
        section?: Section['id'] | 'changelog' | 'support'
      }
    | { type: 'open-profile-note'; author: string },
) {
  v.parse(AcknowledgementSchema, await browser.runtime.sendMessage(request))
}

/**
 * Open a tool whose background handler returns a boolean acknowledgment.
 * @param type - Tool supported by both the content script and the popup.
 */
export async function openTool(type: 'open-visibility' | 'open-bookmarks') {
  v.parse(v.literal(true), await browser.runtime.sendMessage({ type }))
}
