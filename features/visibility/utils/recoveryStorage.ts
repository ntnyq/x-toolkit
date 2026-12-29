import { browser } from '#imports'
import { LOCAL_WINDOW_MS } from '../constants/checks'
import { RECOVERY_PREFIX } from '../constants/report'
import { captureReply, readRecovery } from './recovery'
import type { LocalObservation } from './local'
import type { Recovery } from './recovery'

/**
 * Match recovery keys to the normal windows that still own their profile tabs.
 *
 * @param windowId - Restrict lookups to one window during an observation.
 * @returns Browser-issued window IDs indexed by recovery key.
 */
async function readRecoverySources(windowId?: number) {
  const tabs = await browser.tabs.query(
    windowId === undefined ? {} : { windowId },
  )

  return new Map(
    tabs
      .filter(tab => !tab.incognito && tab.id !== undefined)
      .map(tab => [RECOVERY_PREFIX + tab.id, tab.windowId]),
  )
}

/**
 * Recheck the saved deadline under the writer lock. A queued alarm can fire
 * after a new observation has already extended the report's lifetime.
 *
 * @param alarmKey - Fired alarm, or all reports during startup and updates.
 */
export async function restoreRecoveryAlarms(alarmKey?: string) {
  await navigator.locks.request(RECOVERY_PREFIX, async () => {
    const [stored, sources] = await Promise.all([
      browser.storage.local.get(alarmKey ?? null),
      readRecoverySources(),
    ])

    for (const [key, value] of Object.entries(stored)) {
      if (!key.startsWith(RECOVERY_PREFIX)) {
        continue
      }

      const windowId = sources.get(key)
      const saved =
        windowId === undefined ? undefined : readRecovery(value, windowId)

      if (saved) {
        await browser.alarms.create(key, { when: saved.at + LOCAL_WINDOW_MS })
      } else {
        await browser.storage.local.remove(key)
      }
    }
  })
}

/**
 * Remove a closed or invalid profile's report after pending writes settle.
 *
 * @param key - Recovery storage key shared with the expiry alarm.
 */
export async function removeRecovery(key: string) {
  await navigator.locks.request(RECOVERY_PREFIX, async () => {
    await browser.storage.local.remove(key)
    await browser.alarms.clear(key)
  })
}

/**
 * Serialize report edits and incoming pages before any asynchronous tab lookup.
 * A profile update addresses one key. Reply events can match multiple reports.
 *
 * @param windowId - Normal window containing the profile and conversation.
 * @param change - Browser-identified observation or report edit.
 */
export async function updateRecovery(
  windowId: number,
  change:
    | LocalObservation
    | { key: string; update: (saved?: Recovery) => Recovery | undefined },
) {
  await navigator.locks.request(RECOVERY_PREFIX, async () => {
    const sources = await readRecoverySources(windowId)
    const keys = 'key' in change ? [change.key] : [...sources.keys()]
    const stored = await browser.storage.local.get(keys)

    for (const key of keys) {
      if (sources.get(key) !== windowId) {
        continue
      }

      const saved = readRecovery(stored[key], windowId)
      const report =
        'key' in change
          ? change.update(saved)
          : saved && captureReply(saved, change)

      if (!report) {
        continue
      }

      await browser.storage.local.set({ [key]: report })
      await browser.alarms.create(key, { when: report.at + LOCAL_WINDOW_MS })
    }
  })
}
