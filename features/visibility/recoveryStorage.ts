import { browser } from '#imports'
import { LOCAL_WINDOW_MS } from './local'
import { captureReply, readRecovery, RECOVERY_PREFIX } from './recovery'
import type { LocalObservation } from './local'
import type { Recovery } from './recovery'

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
    const keys =
      'key' in change
        ? [change.key]
        : (await browser.tabs.query({ windowId }))
            .filter(tab => !tab.incognito && tab.id !== undefined)
            .map(tab => RECOVERY_PREFIX + tab.id)
    const stored = await browser.storage.local.get(keys)

    for (const key of keys) {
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
