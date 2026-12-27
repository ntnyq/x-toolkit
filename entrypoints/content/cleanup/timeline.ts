import { isLiveRecommendation } from './broadcasts'
import { collectPromotedSuggestions, getAdEvidence } from './promoted'
import type { AdMatch } from '~/features/ad-stats/model'
import type { CleanupPreferences } from './types'

/**
 * Custom home tabs share /home. Check the active tab when X renders a tab bar.
 * @returns Whether the timeline uses a supported home feed.
 */
function isHomeTimeline() {
  const selected = document.querySelector(
    'main [data-testid="primaryColumn"] [role="tablist"] [role="tab"][aria-selected="true"]',
  )

  const href = selected?.getAttribute('href')

  if (href) {
    return /^\/home(?:[?#]|$)/.test(href)
  }

  if (selected?.matches('[data-testid="ForYou"],[data-testid="Following"]')) {
    return true
  }

  const tabs = selected
    ?.closest('[role="tablist"]')
    ?.querySelectorAll('[role="tab"]')

  // X puts the two built-in feeds before pinned lists in the home tab strip.
  if (tabs && tabs.length >= 2) {
    return selected === tabs[0] || selected === tabs[1]
  }

  return (
    !selected
    || /^(?:For you|Following|为你推荐|推荐|正在关注|為你推薦|正在跟隨|おすすめ|フォロー中|추천|팔로잉)$/i.test(
      selected.textContent?.trim() ?? '',
    )
  )
}

/**
 * @param flags - Selected feed filters.
 * @param path - Current route without search parameters.
 * @returns Ordinary cleanup targets and separately reviewable ad matches.
 */
export function getHiddenRows(flags: CleanupPreferences, path: string) {
  const next = new Set<Element>()
  const ads = new Map<Element, AdMatch>()

  const home = /^\/home\/?$/.test(path)
  const search = /^\/search\/?$/.test(path)
  const statusId = /^\/(?:\w+|i\/web)\/status\/(\d+)\/?$/.exec(path)?.[1]

  if (
    flags.promotedSuggestions
    && (home || search || statusId || /^\/explore(?:\/|$)/.test(path))
  ) {
    collectPromotedSuggestions(ads)
  }

  const hideAds = home
    ? flags.ads
    : flags.searchReplyAds && (search || !!statusId)

  if (
    home
      ? (hideAds || flags.recommendations || flags.liveCards)
        && isHomeTimeline()
      : hideAds
  ) {
    for (const row of document.querySelectorAll(
      home
        ? 'main [data-testid="primaryColumn"] section [data-testid="cellInnerDiv"], main [id^="urt:home"] > ul > li'
        : 'main [data-testid="primaryColumn"] section [data-testid="cellInnerDiv"]',
    )) {
      if (
        row.closest(
          '[role="dialog"],article,[data-slot="embedded-tweet-frame"]',
        )
        || row.querySelector(
          '[data-testid="cellInnerDiv"],[role="dialog"],[data-slot="embedded-tweet-frame"]',
        )
      ) {
        continue
      }

      if (row.querySelector('article')) {
        const evidence = hideAds && getAdEvidence(row, statusId)

        if (evidence) {
          if (home) {
            ads.set(row, `home:${evidence}`)
          } else if (evidence !== 'link') {
            ads.set(row, `${search ? 'search' : 'replies'}:${evidence}`)
          }
        }
      } else if (home && flags.liveCards && isLiveRecommendation(row)) {
        next.add(row)
      } else if (
        home
        && flags.recommendations
        && !row.querySelector(
          'video,[data-testid="tweetText"],[data-testid="videoPlayer"],[data-testid="broadcastReplay"]',
        )
        && row.querySelector(
          '[data-testid="UserCell"],a[href^="/i/connect_people"],a[href="/who_to_follow"]',
        )
      ) {
        next.add(row)
        const heading = row.previousElementSibling

        if (
          heading?.matches('[data-testid="cellInnerDiv"]')
          && !heading.querySelector('article')
          && /^(?:Who to follow|推荐关注|推薦跟隨|おすすめユーザー|팔로우 추천)$/.test(
            heading.querySelector('h2')?.textContent?.trim() ?? '',
          )
        ) {
          next.add(heading)
        }
      }
    }
  }

  return {
    next,
    ads,
  }
}
