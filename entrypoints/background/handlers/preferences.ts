import * as v from 'valibot'
import { browser } from '#imports'
import { AI_MESSAGES } from '~/features/ai/constants/messages'
import { updateAiHistory } from '~/features/ai/service'
import { CommandRequestSchema } from '~/features/command-palette/utils/changes'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { isOptionsUrl } from '~/utils/extension/sender'
import { isXUrl } from '~/utils/video/identity'
import { updateCommand } from '../commandPreferences'
import {
  DefaultsSchema,
  PostBarUpdateSchema,
  saveDefaults,
  updatePostBar,
} from '../preferences'
import type { MessageContext } from './context'

/**
 * Validate the writing surface and command policy before modifying settings.
 * @param context - Browser message, original sender and response channel.
 * @returns True only when the response channel must remain open.
 */
export function handlePreferences(context: MessageContext) {
  const { type, message, sender, sendResponse } = context

  const options = browser.runtime.getURL('/options.html')
  const isOptions = isOptionsUrl(sender.url, options)
  const isContent = !!sender.tab && isXUrl(sender.url)

  if (
    sender.id !== browser.runtime.id
    || sender.frameId !== 0
    || (!isOptions && !isContent)
  ) {
    return
  }

  let operation: Promise<boolean>

  if (type === PREFERENCE_MESSAGES.updateCommand) {
    if (
      !v.is(CommandRequestSchema, message)
      || (message.change.action === 'record'
        && (!isContent || sender.tab?.incognito))
      || (message.change.action === 'trigger' && !isOptions)
    ) {
      return
    }

    operation = updateCommand(message.change)
  } else if (
    type === PREFERENCE_MESSAGES.updatePostBar
    && v.is(PostBarUpdateSchema, message)
  ) {
    operation = updatePostBar(message).then(() => true)
  } else if (
    isOptions
    && v.is(
      v.strictObject({ type: v.literal(AI_MESSAGES.clearHistory) }),
      message,
    )
  ) {
    operation = updateAiHistory().then(() => true)
  } else if (
    isContent
    && v.is(
      v.strictObject({
        type: v.literal(AI_MESSAGES.rememberLanguage),
        language: v.pipe(v.string(), v.nonEmpty(), v.maxLength(256)),
      }),
      message,
    )
  ) {
    operation = updateAiHistory(message.language).then(() => true)
  } else if (isContent && v.is(DefaultsSchema, message)) {
    operation = saveDefaults(message)
  } else {
    return
  }

  operation.then(sendResponse).catch(() => sendResponse(false))

  return true
}
