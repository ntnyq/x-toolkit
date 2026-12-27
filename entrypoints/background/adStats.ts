import * as v from 'valibot'
import { browser } from '#imports'
import {
  AD_STATS_KEY,
  AdReportSchema,
  readAdCounts,
} from '~/features/ad-stats/model'
import { isXUrl } from '~/utils/video/identity'
import type { AdCounter } from '~/features/ad-stats/model'

/**
 * Serialize writes from all X tabs, including resets from extension settings.
 */
let pending = Promise.resolve()

/**
 * @param matches - Hidden placements and diagnostics, or an empty list for an explicit reset.
 * @returns Completion of the writes to both storage areas.
 */
async function writeCounts(matches: AdCounter[]) {
  await Promise.all(
    [browser.storage.local, browser.storage.session].map(async area => {
      if (!matches.length) {
        await area.remove(AD_STATS_KEY)

        return
      }

      const counts = readAdCounts((await area.get(AD_STATS_KEY))[AD_STATS_KEY])

      for (const key of matches) {
        counts[key] = Math.min(Number.MAX_SAFE_INTEGER, (counts[key] ?? 0) + 1)
      }

      await area.set({ [AD_STATS_KEY]: counts })
    }),
  )
}

/**
 * Only browser-provided sender metadata is trusted for authorization.
 */
interface AdSender {
  /**
   * Extension identity supplied by the runtime.
   */
  id?: string
  /**
   * Only main-frame X pages can report matches.
   */
  frameId?: number
  /**
   * The runtime supplies a tab for page content scripts.
   */
  tab?: unknown
  /**
   * Full sender URL, including the settings fragment.
   */
  url?: string
}

/**
 * @param message - Raw extension message.
 * @param sender - Browser-provided origin and tab.
 * @returns Whether an authorized counter update completed successfully.
 */
export async function handleAdStats(message: unknown, sender: AdSender) {
  if (sender.id !== browser.runtime.id) {
    return false
  }

  const report = v.safeParse(AdReportSchema, message)

  if (report.success) {
    if (!sender.tab || sender.frameId !== 0 || !isXUrl(sender.url)) {
      return false
    }
  } else if (
    sender.url?.split('#')[0] !== browser.runtime.getURL('/options.html')
    || !v.is(v.strictObject({ type: v.literal('clear-ad-stats') }), message)
  ) {
    return false
  }

  const update = pending.then(() =>
    writeCounts(report.success ? report.output.matches : []),
  )

  pending = update.catch(() => undefined)

  return update.then(() => true).catch(() => false)
}
