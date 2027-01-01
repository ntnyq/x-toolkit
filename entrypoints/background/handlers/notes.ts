import * as v from 'valibot'
import { browser } from '#imports'
import { NoteFrameRequestSchema } from '~/features/notes/utils/frame'
import type { MessageContext } from './context'

/**
 * Forward validated editor requests only to the top frame of the owning tab.
 * @param context - Original sender, envelope and response channel.
 * @returns True for an asynchronous response, undefined for an unclaimed message.
 */
export function handleNoteFrame(context: MessageContext) {
  const { message, sender, sendResponse } = context

  if (
    sender.id !== browser.runtime.id
    || sender.tab?.id === undefined
    || sender.tab.incognito
    || !sender.frameId
    || sender.url?.split('#')[0] !== browser.runtime.getURL('/note.html')
    || !v.is(NoteFrameRequestSchema, message)
  ) {
    return
  }

  browser.tabs
    .sendMessage(sender.tab.id, message, { frameId: 0 })
    .then(sendResponse)
    .catch(() => sendResponse(null))

  return true
}
