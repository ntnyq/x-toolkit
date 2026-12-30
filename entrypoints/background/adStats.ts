import * as v from 'valibot'
import { browser } from '#imports'
import {
  AD_STATS_KEY,
  OPERATIONS,
} from '~/features/ad-stats/constants/counters'
import { STRUCTURE_KEYS } from '~/features/ad-stats/constants/diagnostics'
import { AD_MESSAGES } from '~/features/ad-stats/constants/messages'
import { addType } from '~/features/ad-stats/utils/diagnostics'
import { addField } from '~/features/ad-stats/utils/fields'
import { AdReportSchema, readAdCounts } from '~/features/ad-stats/utils/model'
import { isXUrl } from '~/utils/video/identity'
import type { AdCounter, StructureTotals } from '~/features/ad-stats/types'
import type { StructureCounts } from '~/features/ad-stats/utils/structure'

/**
 * Serialize writes from all X tabs, including resets from extension settings.
 */
let pending = Promise.resolve()

/**
 * @param matches - Hidden placements and diagnostics, or an empty list for an explicit reset.
 * @param structure - Aggregate counts from a single validated response.
 * @returns Completion of the writes to both storage areas.
 */
async function writeCounts(matches: AdCounter[], structure?: StructureCounts) {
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

      if (structure) {
        const targets: StructureTotals[] = [counts]
        const operation = OPERATIONS.find(key => structure[key] === 1)

        if (operation) {
          targets.push(((counts.operations ??= {})[operation] ??= {}))
        }

        for (const target of targets) {
          for (const field of structure.fields ?? []) {
            addField((target.fields ??= []), field)
          }

          for (const { name, count } of structure.types ?? []) {
            addType((target.types ??= []), name, count)
          }

          for (const key of STRUCTURE_KEYS) {
            const value = structure[key]

            if (value) {
              target[key] = Math.min(
                Number.MAX_SAFE_INTEGER,
                (target[key] ?? 0) + value,
              )
            }
          }
        }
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
    || !v.is(
      v.strictObject({ type: v.literal(AD_MESSAGES.clearAdStats) }),
      message,
    )
  ) {
    return false
  }

  const update = pending.then(() =>
    report.success
      ? writeCounts(report.output.matches, report.output.structure)
      : writeCounts([]),
  )

  pending = update.catch(() => undefined)

  return update.then(() => true).catch(() => false)
}
