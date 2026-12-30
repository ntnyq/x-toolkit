import { browser } from '#imports'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import type { CommandChange } from '../types'

/**
 * Send the user's intent instead of replacing a list from a possibly stale tab.
 * @param change - One validated operation for the background writer.
 * @throws When the background rejects the operation or storage fails.
 */
export async function writeCommand(change: CommandChange) {
  const saved = await browser.runtime.sendMessage({
    type: PREFERENCE_MESSAGES.updateCommand,
    change,
  })

  if (saved !== true) {
    throw new Error('Command preference update rejected')
  }
}
