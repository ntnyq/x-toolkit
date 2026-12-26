import type { CleanupPreferences } from './types'

/**
 * @param flags - Organization and verification preferences.
 * @returns Badge selectors scoped to account names. Unknown colors stay visible.
 */
export function getBadgeSelectors(flags: CleanupPreferences) {
  const hidden: string[] = []
  const name =
    'main :is([data-testid="User-Name"],[data-testid="UserName"],[data-testid="UserCell"])'
  const check = `${name} svg:is([data-testid="icon-verified"],[data-testid="verificationBadge"])`

  if (flags.affiliations) {
    hidden.push(
      `${name} :is([data-testid="affiliateBadge"],[data-testid="UserAffiliateBadge"],a[href$="/affiliates"]:not(:has([data-testid^="UserAvatar-Container-"])),[data-testid="User-Name"] img[src*="/profile_images/"]:not([data-testid^="UserAvatar-Container-"] *))`,
    )
  }

  if (flags.blueChecks) {
    hidden.push(
      `${check}:is([data-verified-type="Blue"],:not([data-verified-type]):is([style*="rgb(29, 155, 240)"],[fill="#1d9bf0" i],[style*="#1d9bf0" i]):not(:has(linearGradient)))`,
    )
  }

  if (flags.officialChecks) {
    hidden.push(
      `${check}:is([data-verified-type="Business"],[data-verified-type="Government"],:not([data-verified-type]):is([style*="rgb(130, 154, 171)"],[style*="rgb(83, 100, 113)"],[style*="rgb(232, 168, 0)"],[fill="#829aab" i],:has(linearGradient)))`,
    )
  }

  return hidden
}
