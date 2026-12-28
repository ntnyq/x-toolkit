import type { AdMatch } from '~/features/ad-stats/model'

/**
 * Match exact header labels in the five supported interface languages.
 */
const DISCLOSURE =
  /^(?:Ad|Promoted|广告|廣告|推广|推廣|プロモーション|広告|광고)$/

/**
 * @param post - Outer post on the redesigned home timeline.
 * @returns Whether X labels the attachment with its advertiser's domain.
 */
function hasAdSource(post: Element) {
  for (const link of post.querySelectorAll(
    '[id$="-attachments"] > div > a[target="_blank"][href^="https://"]',
  )) {
    if (
      link.closest('article') !== post
      || link.closest(
        '[role="link"],[data-testid="quoteTweet"],[data-testid="tweetText"]',
      )
      || !link.querySelector(':scope > div:only-child')
    ) {
      continue
    }

    const domain = /^Ad from ([\w-]+(?:\.[\w-]+)+)$/i
      .exec(link.textContent?.trim() ?? '')?.[1]
      ?.toLowerCase()

    if (!domain) {
      continue
    }

    try {
      const url = new URL(link.getAttribute('href') ?? '')

      // X can show the parent domain for a campaign on a subdomain.
      if (
        url.searchParams.get('twclid')
        && (url.hostname === domain
          || url.hostname.endsWith(`.${domain}`)
          // A Bitly campaign can name the final advertiser without exposing
          // its domain in the URL. Never follow redirects to resolve it.
          || (url.host === 'bit.ly'
            && !url.username
            && !url.password
            && /^\/[\w-]+\/?$/.test(url.pathname)))
      ) {
        return true
      }
    } catch {
      // Ignore incomplete attachment URLs during rendering.
    }
  }

  return false
}

/**
 * The redesigned timeline discloses ads beside the menu or below an attachment.
 * @param post - Outer article in a home list item.
 * @returns Whether the outer post has a matching disclosure link.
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
      menu.closest('article') !== post
      || menu.closest('article [role="link"],[data-testid="quoteTweet"]')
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
      link?.closest('article') === post
      && link.getAttribute('href') === `/${owner}`
      && DISCLOSURE.test(link.textContent?.trim() ?? '')
      && !link.closest(
        '[data-testid="User-Name"],[data-testid="tweetText"], [data-testid="card.wrapper"]',
      )
    ) {
      return true
    }
  }

  return (
    post.parentElement?.matches('[role="article"]') === true
    && hasAdSource(post)
  )
}

/**
 * @param row - One timeline cell.
 * @returns The single outer post. Only indexed home rows have a reliable
 * wrapper that separates a nested quote from a second independent post.
 */
function getOuterPost(row: Element) {
  const articles = row.querySelectorAll('article')
  const post = articles[0]

  if (
    !post
    || row.querySelector('[role="dialog"],[data-slot="embedded-tweet-frame"]')
  ) {
    return
  }

  if (
    articles.length === 1
    || (row.matches('li[data-index]')
      && post.parentElement?.parentElement === row
      && post.parentElement.matches('[role="article"][data-href]')
      && [...articles].every(article => post.contains(article)))
  ) {
    return post
  }
}

/**
 * Read only the outer post permalink. A quoted post can be a paid placement
 * elsewhere without making the quoting post an advertisement.
 * @param row - One candidate timeline cell.
 * @returns The unambiguous top-level ID, if present.
 */
export function getAdPostId(row: Element) {
  const post = getOuterPost(row)

  if (!post) {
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
  const post = getOuterPost(row)

  if (!post) {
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
