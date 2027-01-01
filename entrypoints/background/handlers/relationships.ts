import * as v from 'valibot'
import { browser } from '#imports'
import { saveRelationships } from '~/features/relationships/services/storage'
import { UpdateSchema } from '~/features/relationships/utils/model'
import { isXUrl } from '~/utils/video/identity'
import type { MessageContext } from './context'

/**
 * Accept relationship observations only from regular extension content scripts.
 * @param context - Original sender, envelope and response channel.
 * @returns True for an asynchronous response, undefined for an unclaimed message.
 */
export function handleRelationshipUpdate(context: MessageContext) {
  const { message, sender, sendResponse } = context

  if (
    sender.id !== browser.runtime.id
    || !sender.tab
    || sender.tab.incognito
    || !isXUrl(sender.url)
  ) {
    return
  }

  const update = v.safeParse(UpdateSchema, message)

  if (!update.success) {
    return
  }

  saveRelationships(update.output)
    .then(() => sendResponse(true))
    .catch(() => sendResponse(false))

  return true
}
