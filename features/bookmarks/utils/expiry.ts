import { browser } from '#imports'
import { logger } from '~/utils/logger'
import { SOURCE_EXPIRY_ALARM } from '../constants'
import { expireSources } from './repository'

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
