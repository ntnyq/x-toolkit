import type { CleanupPreferences } from './types'

/**
 * @param flags - Independent Space entry switches.
 * @param home - Whether the top recommendation strip belongs to Home.
 * @returns Selectors that leave avatar images and text links intact.
 */
export function getSpaceSelectors(flags: CleanupPreferences, home: boolean) {
  const hidden: string[] = []
  const primary = 'main :is([data-testid="primaryColumn"],[id^="urt:home"])'

  if (home && flags.homeSpaces) {
    hidden.push(
      `${primary} :is([data-testid="SpaceDock"],[data-testid="SpacesBar"],[data-testid="spaceCarousel"],[role="region"]:has(> a[href^="/i/spaces/"]):not(:has(article,video,[data-testid="cellInnerDiv"],[role="tablist"]))):not(article *,[role="dialog"] *)`,
    )
  }

  if (flags.spaceCards) {
    hidden.push(
      `${primary} article :is([data-testid="SpaceCard"],[data-testid="audioSpace"],[data-testid="card.wrapper"]:has(a[href^="/i/spaces/"]),a[href^="/i/spaces/"]:has([data-testid="card.wrapper"])):not([data-testid="tweetText"] *,[role="dialog"] *)`,
    )
  }

  if (flags.spaceRings) {
    hidden.push(
      'main [data-testid^="UserAvatar-Container-"] :is([data-testid="SpaceRing"],[data-testid="spaceIndicator"],a[href^="/i/spaces/"]):not(:has(img))',
    )
  }

  return hidden
}
