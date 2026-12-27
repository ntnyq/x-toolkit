import type { AdMatch } from '~/features/ad-stats/model'

/**
 * Match exact header labels in the five supported interface languages.
 */
const DISCLOSURE =
  /^(?:Ad|Promoted|广告|廣告|推广|推廣|プロモーション|広告|광고)$/

/**
 * The redesigned timeline puts a disclosure link beside the overflow menu.
 * Require the link to point to the owner of the enclosing post.
 * @param post - Sole article in a home list item.
 * @returns Whether its own menu has a matching disclosure.
 */
function hasDisclosureLink(post: Element) {
  const owner = /^\/(\w+)\/status\/\d+$/.exec(
    post.parentElement?.dataset['href'] ?? '',
  )?.[1]

  if (!owner) {
    return false
  }

  for (const menu of post.querySelectorAll(
    'button[data-slot="xds-menu-trigger"][aria-haspopup="menu"]',
  )) {
    if (
      menu.closest('article [role="link"],[data-testid="quoteTweet"]')
      || !menu.querySelector('use[href="#icon-more-dots-hor"]')
    ) {
      continue
    }

    // X renders the disclosure either directly before the menu or in a wrapper.
    const sibling = menu.previousElementSibling
    const link = sibling?.matches('a')
      ? sibling
      : menu.parentElement?.querySelector(':scope > div > a')

    if (
      link?.getAttribute('href') === `/${owner}`
      && DISCLOSURE.test(link.textContent?.trim() ?? '')
      && !link.closest(
        '[data-testid="User-Name"],[data-testid="tweetText"], [data-testid="card.wrapper"]',
      )
    ) {
      return true
    }
  }

  return false
}

/**
 * Read only the outer post permalink. A quoted post can be a paid placement
 * elsewhere without making the quoting post an advertisement.
 * @param row - One candidate timeline cell.
 * @returns The unambiguous top-level ID, if present.
 */
export function getAdPostId(row: Element) {
  const articles = row.querySelectorAll('article')
  const post = articles[0]

  if (
    !post
    || articles.length !== 1
    || row.querySelector('[role="dialog"],[data-slot="embedded-tweet-frame"]')
  ) {
    return
  }

  if (row.matches('li')) {
    return /^\/\w+\/status\/(\d{1,25})$/.exec(
      post.parentElement?.dataset['href'] ?? '',
    )?.[1]
  }

  if (!post.matches('[data-testid="tweet"]')) {
    return
  }

  const time = post.querySelector(
    '[data-testid="User-Name"] a[href*="/status/"] time',
  )

  if (
    !time
    || time.closest(
      '[data-testid="quoteTweet"],[role="link"],[data-testid="tweetText"],[data-testid="card.wrapper"]',
    )
  ) {
    return
  }

  return /^\/(?:\w+|i\/web)\/status\/(\d{1,25})(?:[?#].*)?$/.exec(
    time.closest('a')?.getAttribute('href') ?? '',
  )?.[1]
}

/**
 * Restrict the ad label to the post header. An ordinary post can contain
 * tracking wrappers around its media, links and other embedded content.
 * @param row - One virtualized timeline cell.
 * @param statusId - Preserve the directly opened post on conversation pages.
 * @returns The disclosure source, or false for an ordinary or ambiguous row.
 */
export function getAdEvidence(
  row: Element,
  statusId?: string,
): 'link' | 'indicator' | 'header' | false {
  const articles = row.querySelectorAll('article')
  const post = articles[0]

  if (
    articles.length !== 1
    || !post
    || row.querySelector('[role="dialog"],[data-slot="embedded-tweet-frame"]')
  ) {
    return false
  }

  if (statusId) {
    const id = getAdPostId(row)

    if (!id || id === statusId) {
      return false
    }
  }

  if (row.matches('li')) {
    return hasDisclosureLink(post) ? 'link' : false
  }

  return getClassicEvidence(post, row)
}

/**
 * @param post - Classic tweet with a dedicated author header.
 * @param row - Boundary for the optional placement wrapper.
 * @returns The qualifying header signal, or false if none belongs to the post.
 */
function getClassicEvidence(post: Element, row: Element) {
  if (!post.matches('[data-testid="tweet"]')) {
    return false
  }

  const tracking = post.closest('[data-testid="placementTracking"]')
  const menu = post.querySelector('[data-testid="caret"]')

  if (
    !menu
    || menu.closest(
      '[data-testid="quoteTweet"],[role="link"],[data-testid="tweetText"]',
    )
  ) {
    return false
  }

  // Stop at the smallest header containing the author and overflow menu.
  for (
    let header = menu.parentElement;
    header && header !== post;
    header = header.parentElement
  ) {
    if (!header.querySelector('[data-testid="User-Name"]')) {
      continue
    }

    if (
      header.querySelector(
        '[data-testid="tweetText"],[data-testid="quoteTweet"],[data-testid="videoPlayer"],[role="group"]',
      )
    ) {
      return false
    }

    for (const label of header.querySelectorAll(
      '[data-testid="promotedIndicator"],[data-testid="ad"],span',
    )) {
      if (
        label.closest(
          'a,button,[role="link"],[data-testid="User-Name"],[data-testid="card.wrapper"],[data-testid="tweetText"]',
        )
      ) {
        continue
      }

      if (
        label.matches('[data-testid="promotedIndicator"],[data-testid="ad"]')
      ) {
        return 'indicator'
      }

      if (
        tracking
        && row.contains(tracking)
        && !label.children.length
        && DISCLOSURE.test(label.textContent?.trim() ?? '')
      ) {
        return 'header'
      }
    }

    return false
  }

  return false
}

/**
 * Hide only the marked suggestion, preserving siblings and enclosing modules.
 * @param rows - Shared collection restored on the next scan or pause.
 */
export function collectPromotedSuggestions(rows: Map<Element, AdMatch>) {
  for (const item of document.querySelectorAll(
    'main :is([data-testid="sidebarColumn"],[data-testid="primaryColumn"]) :is([data-testid="trend"],[data-testid="UserCell"],[data-testid="whoToFollowSspAd"])',
  )) {
    if (
      item.closest('article,[role="dialog"],[data-slot="embedded-tweet-frame"]')
      || item.querySelector(
        'article,[data-testid="UserCell"],[data-testid="trend"]',
      )
    ) {
      continue
    }

    // Account names and trend titles can themselves be "Ad". Require a dedicated marker.
    if (
      item.matches('[data-testid="whoToFollowSspAd"]')
      || item.querySelector(
        '[data-testid="promotedIndicator"],[data-testid="ad"]',
      )
    ) {
      rows.set(
        item,
        item.matches('[data-testid="whoToFollowSspAd"]')
          ? 'sidebar:slot'
          : item.matches('[data-testid="trend"]')
            ? 'trend:indicator'
            : 'account:indicator',
      )
    }
  }
}
