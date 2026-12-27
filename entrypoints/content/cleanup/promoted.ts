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

    const link = menu.parentElement?.querySelector(':scope > div > a')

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
 * Restrict the ad label to the post header. An ordinary post can contain
 * tracking wrappers around its media, links and other embedded content.
 * @param row - One virtualized timeline cell.
 * @param statusId - Preserve the directly opened post on conversation pages.
 * @returns Whether the sole article carries its own ad disclosure.
 */
export function isPromotedRow(row: Element, statusId?: string) {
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
    // Replies have their own timestamp link. Keep unidentifiable and focal posts.
    const time = post.querySelector(
      '[data-testid="User-Name"] a[href*="/status/"] time',
    )
    const href = time?.closest('a')?.getAttribute('href') ?? ''
    const id = /^\/\w+\/status\/(\d+)$/.exec(href)?.[1]

    if (
      !id
      || id === statusId
      || time?.closest('[data-testid="quoteTweet"],[role="link"]')
    ) {
      return false
    }
  }

  if (row.matches('li')) {
    return hasDisclosureLink(post)
  }

  return hasClassicDisclosure(post, row)
}

/**
 * @param post - Classic tweet with a dedicated author header.
 * @param row - Boundary for the optional placement wrapper.
 * @returns Whether the header explicitly labels this tweet as promoted.
 */
function hasClassicDisclosure(post: Element, row: Element) {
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

    return [
      ...header.querySelectorAll(
        '[data-testid="promotedIndicator"],[data-testid="ad"],span',
      ),
    ].some(label => {
      if (
        label.closest(
          'a,button,[role="link"],[data-testid="User-Name"],[data-testid="card.wrapper"],[data-testid="tweetText"]',
        )
      ) {
        return false
      }

      return (
        label.matches('[data-testid="promotedIndicator"],[data-testid="ad"]')
        || Boolean(
          tracking
          && row.contains(tracking)
          && !label.children.length
          && DISCLOSURE.test(label.textContent?.trim() ?? ''),
        )
      )
    })
  }

  return false
}

/**
 * Hide only the marked suggestion, preserving siblings and enclosing modules.
 * @param rows - Shared collection restored on the next scan or pause.
 */
export function collectPromotedSuggestions(rows: Set<Element>) {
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
      rows.add(item)
    }
  }
}
