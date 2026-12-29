import { browser } from '#imports'
import { logger } from '~/utils/logger'
import { expireSources } from './repository'

/**
 * One deadline covers all accounts in the shared bookmark database.
 */
export const SOURCE_EXPIRY_ALARM = 'expire-bookmark-sources'

/**
 * Serialize alarm replacement across the worker and open library pages.
 * A failed alarm must not invalidate an already committed scan or refresh.
 */
export async function scheduleSourceExpiry() {
  try {
    await navigator.locks.request(SOURCE_EXPIRY_ALARM, async () => {
      const when = await expireSources()

      if (when === undefined) {
        await browser.alarms.clear(SOURCE_EXPIRY_ALARM)
      } else {
        await browser.alarms.create(SOURCE_EXPIRY_ALARM, { when })
      }
    })
  } catch (error) {
    logger.warn('Could not schedule bookmark source expiry', error)
  }
}
