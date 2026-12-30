import * as v from 'valibot'
import { browser } from '#imports'
import {
  ACTIVITY_ACTIONS,
  MAINTENANCE_ACTIONS,
} from '~/schemas/browsing-history/activity'
import { ReadingSchema } from './model'
import { readActivityAccounts, updateActivity } from './repository'

/**
 * Tell open timelines to remove stale styles without changing history.
 * @param viewerId - Account selected in settings or the floating panel.
 */
export async function clearReadRecords(viewerId: string) {
  await updateActivity(viewerId, { action: ACTIVITY_ACTIONS.clearRead })
  await browser.storage.local.set({
    readingCleared: { viewerId, at: Date.now() },
  })
}

/**
 * Apply retention on startup and at local midnight even when tracking is off.
 */
export async function expireActivity() {
  const values = await browser.storage.local.get('reading')
  const settings = v.safeParse(ReadingSchema, values['reading'])

  for (const name of ['read', 'progress', 'positions'] as const) {
    for (const id of await readActivityAccounts(name)) {
      await updateActivity(
        id,
        {
          action:
            name === 'positions'
              ? MAINTENANCE_ACTIONS.countPositions
              : name === 'read'
                ? MAINTENANCE_ACTIONS.countRead
                : MAINTENANCE_ACTIONS.countProgress,
        },
        settings.success ? settings.output.days : 30,
      )
    }
  }
}
