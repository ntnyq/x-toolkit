import type { CleanupPreferences } from './types'

/**
 * @param flags - Active interface preferences.
 * @returns Selectors restricted to the corresponding X controls.
 */
export function getSidebarSelectors(flags: CleanupPreferences) {
  const hidden: string[] = []
  const side = 'main [data-testid="sidebarColumn"]'

  if (flags.news) {
    hidden.push(
      `${side} div:has(> [data-testid="news_sidebar"]:only-child)`,
      `${side} [data-testid="news_sidebar"]`,
    )
  }

  if (flags.trends) {
    hidden.push(`${side} div:has(> section:only-child [data-testid="trend"])`)
  }

  if (flags.suggestions) {
    hidden.push(
      `${side} div:has(> div:only-child > aside:only-child a[href^="/i/connect_people"])`,
      `${side} aside:has(a[href^="/i/connect_people"])`,
    )
  }

  if (flags.subscription) {
    hidden.push(
      `${side} aside:has(a:is([href^="/i/premium_sign_up"],[href="/i/premium"]))`,
      `${side} [data-testid="premium-signup-tab"]`,
    )
  }

  if (flags.footer) {
    hidden.push(
      `${side} div:has(> nav:only-child a[href$="/tos"]), ${side} nav:has(a[href$="/tos"])`,
    )
  }

  return hidden
}
