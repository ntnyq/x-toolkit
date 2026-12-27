import { extractProfileHandleFromUrl } from '~/features/archive/utils/sources/pageCapture'
import { createAdIndex } from './adIndex'
import { createAdReview, REVIEW_ATTRIBUTE } from './adReview'
import { getBadgeSelectors } from './badges'
import { getLiveModules } from './broadcasts'
import { collectNavigationRows, getNavigationSelectors } from './navigation'
import { createPlaybackGuard } from './playback'
import { getProfileSelectors } from './profile'
import { getSidebarSelectors } from './sidebar'
import { getSpaceSelectors } from './spaces'
import { getHiddenRows } from './timeline'
import type { ContentScriptContext } from '#imports'
import type { AdCounter } from '~/features/ad-stats/model'
import type { StructureCounts } from '~/features/ad-stats/structure'
import type { CleanupPreferences } from './types'

/**
 * Mark hidden rows, navigation controls and sidebar modules for media and player observers.
 */
const HIDDEN_ROW_ATTRIBUTE = 'data-x-toolkit-hidden'

/**
 * Build CSS only for selected controls. Keep their original layout rules
 * intact so disabling a rule restores X's responsive styles.
 * @param flags - Current switches.
 * @param reading - Home, profile or individual post route.
 * @param home - Enable home-only recommendations.
 * @param profile - Enable profile controls.
 * @returns Page-specific CSS with no selectors for inactive controls.
 */
export function buildCleanupStyles(
  flags: CleanupPreferences,
  reading: boolean,
  home = false,
  profile = false,
) {
  if (!flags.enabled) {
    return ''
  }

  const navigation = getNavigationSelectors(flags)
  const hidden = [
    ...navigation,
    ...getBadgeSelectors(flags),
    ...getSpaceSelectors(flags, home),
  ]

  if (profile) {
    hidden.push(...getProfileSelectors(flags))
  }

  const side = 'main [data-testid="sidebarColumn"]'
  const post =
    'main :is([data-testid="primaryColumn"],[id^="urt:home"]) article [role="group"]:not(article [role="link"] *,[data-testid="quoteTweet"] *)'
  let layout = ''

  if (reading) {
    if (flags.sidebar) {
      hidden.push(side)
      // Match X’s 600px primary column instead of retaining the two-column width.
      layout =
        'main > div:has([data-testid="primaryColumn"]):has([data-testid="sidebarColumn"]){width:600px!important;max-width:100%!important}'
    } else {
      hidden.push(...getSidebarSelectors(flags))
    }

    // Collapse only single-control wrappers, leaving shared actions and extension controls intact.
    for (const control of [
      flags.views && 'a[href$="/analytics"]',
      flags.postGrok
        && 'button:is([aria-label*="Grok" i],[data-testid="grok"])',
    ]) {
      if (control) {
        hidden.push(
          `${post} > div:has(> div:only-child > ${control}:only-child)`,
          `${post} > div:has(> ${control}:only-child)`,
          `${post} ${control}`,
        )
      }
    }
  }

  if (
    flags.ads
    || flags.searchReplyAds
    || flags.promotedSuggestions
    || flags.recommendations
    || flags.liveCards
    || flags.sidebarLive
    || navigation.length
  ) {
    hidden.push(`[${HIDDEN_ROW_ATTRIBUTE}]`)
  }

  // X ignores zero-height measurements and keeps the previous ad height.
  // Leave a measurable 1px row while removing its contents from layout.
  const virtualRow = `main section ul>li[data-index][${HIDDEN_ROW_ATTRIBUTE}]`

  return (
    layout
    + (hidden.length ? `${hidden.join(',')}{display:none!important}` : '')
    + (home && flags.ads
      ? `${virtualRow}{display:block!important;height:1px!important;overflow:hidden!important;visibility:hidden!important}${virtualRow}>*{display:none!important}`
      : '')
    + (flags.ads || flags.searchReplyAds || flags.promotedSuggestions
      ? `[${REVIEW_ATTRIBUTE}]{outline:3px solid #f59e0b!important;outline-offset:-3px!important}`
      : '')
  )
}

/**
 * Reconcile virtual rows before notifying media, history and download observers.
 * @param ctx - Registers playback listeners for the content script lifetime.
 * @param report - Receives hidden placements and independent diagnostic events.
 * @returns A scan hook and a teardown operation for the content-script lifetime.
 */
export function createInterfaceCleanup(
  ctx?: ContentScriptContext,
  report?: (matches: AdCounter[], structure?: StructureCounts) => void,
) {
  const review = createAdReview(report)
  const index = createAdIndex(report)
  const guard = createPlaybackGuard(isHidden, ctx)
  let style: HTMLStyleElement | undefined
  let marked = new Set<Element>()
  let previous: CleanupPreferences | undefined
  let route = ''
  let reading = false
  let hideSidebar = false

  /**
   * Check ownership before acting on a marker left by a previous extension instance.
   * @param element - Article or player from the shared media scan.
   * @returns Whether this cleanup instance currently hides its container.
   */
  function isHidden(element: Element) {
    if (!marked.size) {
      return false
    }

    const row = element.closest(`[${HIDDEN_ROW_ATTRIBUTE}]`)

    return !!row && marked.has(row)
  }

  /**
   * Restore detached rows too, as X may reuse them after navigating back.
   */
  function clear() {
    review.clear()
    style?.remove()
    style = undefined

    for (const row of marked) {
      row.removeAttribute(HIDDEN_ROW_ATTRIBUTE)
    }

    marked.clear()
    previous = undefined
  }

  /**
   * @param articles - Shared article snapshot before visibility filtering.
   * @param flags - Immutable preferences from the storage subscription.
   * @param reviewing - Temporarily outline matches without changing saved settings.
   * @param observing - Leave detected ads visible while collecting diagnostics.
   * @returns Articles still eligible for history and download controls.
   */
  function scan(
    articles: Element[],
    flags: CleanupPreferences,
    reviewing = false,
    observing = false,
  ) {
    if (!flags.enabled) {
      if (previous) {
        clear()
      }

      return articles
    }

    const path = location.pathname
    const home = /^\/home\/?$/.test(path)

    if (previous !== flags || route !== path || !style?.isConnected) {
      const profile =
        !!extractProfileHandleFromUrl(location.href)
        || /^\/\w+\/(?:superfollows|highlights|articles|likes)\/?$/.test(path)

      reading =
        home || profile || /^\/(?:\w+|i\/web)\/status\/\d+\/?$/.test(path)

      hideSidebar = reading && flags.sidebar
      const css = buildCleanupStyles(flags, reading, home, profile)

      style ??= document.createElement('style')

      if (style.textContent !== css) {
        style.textContent = css
      }

      if (!style.isConnected) {
        document.documentElement.append(style)
      }

      previous = flags
      route = path
    }

    const { next, ads } = getHiddenRows(flags, path, index, reviewing)

    collectNavigationRows(flags, next)

    if (reading && flags.sidebarLive && !hideSidebar) {
      for (const module of getLiveModules()) {
        next.add(module)
      }
    }

    if (hideSidebar) {
      const sidebar = document.querySelector(
        'main [data-testid="sidebarColumn"]',
      )

      if (sidebar) {
        next.add(sidebar)
      }
    }

    review.reconcile(ads, next, reviewing, observing)

    for (const row of marked) {
      if (!next.has(row)) {
        row.removeAttribute(HIDDEN_ROW_ATTRIBUTE)
      }
    }

    for (const row of next) {
      if (!row.hasAttribute(HIDDEN_ROW_ATTRIBUTE)) {
        row.setAttribute(HIDDEN_ROW_ATTRIBUTE, '')
      }

      guard.pauseHidden(row)
    }

    marked = next

    return marked.size
      ? articles.filter(article => !isHidden(article))
      : articles
  }

  return {
    scan,
    index,
    clear,
    isHidden,
  }
}
