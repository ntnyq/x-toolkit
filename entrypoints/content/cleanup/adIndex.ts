import type { AdCounter } from '~/features/ad-stats/model'
import type { AdTimeline } from '~/features/ad-stats/signals'
import type { StructureCounts } from '~/features/ad-stats/structure'
import type { CleanupPreferences } from './types'

/**
 * Each feed owns its own public post IDs. A promotion on Home must not hide
 * an organic search result or the focal post on a conversation page.
 * @param report - Forward only aggregate event names to the background.
 * @returns A bounded, document-local index for delayed and recycled rows.
 */
export function createAdIndex(
  report?: (events: AdCounter[], structure?: StructureCounts) => void,
) {
  let route = ''
  const paid = new Map<
    string,
    {
      matched: boolean
      source: NonNullable<AdTimeline['items'][number]['source']>
      reported: boolean
    }
  >()

  /**
   * Drop stale placements when X switches searches or conversation pages.
   */
  function syncRoute() {
    const next =
      location.pathname
      + (location.pathname === '/search' ? location.search : '')

    if (route !== next) {
      paid.clear()
      route = next
    }
  }

  /**
   * @param timeline - A validated response stripped to placement metadata.
   * @param flags - Respect the corresponding opt-in switch and master pause.
   * @param reviewing - Suspend counters while keeping temporary highlights current.
   */
  function record(
    timeline: AdTimeline,
    flags: CleanupPreferences,
    reviewing: boolean,
  ) {
    syncRoute()
    const { feed, items } = timeline

    if (
      !flags.enabled
      || !(feed === 'home' || feed === 'following'
        ? flags.ads
        : flags.searchReplyAds)
    ) {
      return
    }

    const events: AdCounter[] = ['responses']

    if (!timeline.parsed) {
      events.push('unparsed')
    }

    for (const { id, source } of items) {
      const key = `${feed}:${id}`

      if (!source) {
        paid.delete(key)
        continue
      }

      const entry = paid.get(key) ?? { matched: false, source, reported: false }

      if (!entry.reported && !reviewing) {
        events.push(source)
        entry.reported = true
      }

      paid.delete(key)
      paid.set(key, entry)

      // Keep at most the latest 1,000 promoted placements per document.
      if (paid.size > 1000) {
        paid.delete(paid.keys().next().value!)
      }
    }

    if (!reviewing) {
      for (let i = 0; i < events.length; i += 256) {
        // Include response counters only with the first batch of detection events.
        report?.(
          events.slice(i, i + 256),
          i === 0 ? timeline.structure : undefined,
        )
      }
    }
  }

  /**
   * @param feed - Active surface of the candidate row.
   * @param id - Verified outer permalink.
   * @param reviewing - Do not count matches during inspection.
   * @returns Whether this post has explicit API evidence for the active feed.
   */
  function match(feed: AdTimeline['feed'], id: string, reviewing: boolean) {
    syncRoute()
    const entry = paid.get(`${feed}:${id}`)

    if (!entry) {
      return false
    }

    if (!entry.matched && !reviewing) {
      report?.(entry.reported ? ['matched'] : [entry.source, 'matched'])
      entry.matched = true
      entry.reported = true
    }

    return true
  }

  /**
   * Do not debit cleared or previous-session counters for late matches.
   */
  function resetCounts() {
    for (const entry of paid.values()) {
      if (!entry.matched) {
        entry.reported = false
      }
    }
  }

  return {
    record,
    match,
    resetCounts,
    clear: () => paid.clear(),
  }
}
