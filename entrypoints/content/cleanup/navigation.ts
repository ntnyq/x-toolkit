import type { Preferences } from './types'

/**
 * @param flags - Active interface preferences.
 * @returns Selectors restricted to the corresponding X controls.
 */
export function getNavigationSelectors(flags: Preferences) {
  const hidden: string[] = []

  if (flags.navGrok) {
    hidden.push('header nav a[href="/i/grok"]')
  }

  if (flags.navPremium) {
    hidden.push(
      'header nav a:is([href="/i/premium"],[href^="/i/premium_sign_up"])',
    )
  }

  if (flags.navCommunities) {
    hidden.push('header nav a[href$="/communities"]')
  }

  if (flags.floatingGrok) {
    hidden.push(
      '[data-testid="GrokDrawer"] > button[data-testid="GrokDrawerHeader"]:only-child',
    )
  }

  return hidden
}
