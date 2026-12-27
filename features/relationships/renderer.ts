import { i18n } from '#i18n'
import { activeLocale } from '~/utils/language'
import type { Relationship } from './model'

/**
 * Arrow geometry and fill shared by the page and settings legend.
 */
export const BADGES = {
  mutual: { color: '#008362', path: 'M3 6h14l-4-4M17 14H3l4 4' },
  outgoing: { color: '#bd5600', path: 'M3 10h14m-5-5 5 5-5 5' },
  incoming: { color: '#126bb6', path: 'M17 10H3m5-5-5 5 5 5' },
}

/**
 * Require both directions to distinguish one-way and mutual relationships.
 * @param user - Target snapshot.
 * @returns Legend key when a relationship is known.
 */
export function getBadge(user: Relationship) {
  if (user.following === undefined || user.followedBy === undefined) {
    return
  }

  if (user.following) {
    return user.followedBy ? 'mutual' : 'outgoing'
  }

  if (user.followedBy) {
    return 'incoming'
  }
}

/**
 * Page annotations use native tooltips and never contain untrusted HTML.
 * @param title - Localized accessible description.
 * @param path - Static SVG path.
 * @returns Inline decoration ready to attach.
 */
function createLabel(title: string, path: string) {
  const label = document.createElement('span')

  label.title = title
  label.setAttribute('role', 'img')
  label.setAttribute('aria-label', title)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const line = document.createElementNS(svg.namespaceURI, 'path')

  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('aria-hidden', 'true')
  line.setAttribute('stroke', 'currentColor')
  line.setAttribute('stroke-width', '1.8')
  line.setAttribute('stroke-linecap', 'round')
  line.setAttribute('stroke-linejoin', 'round')
  line.setAttribute('fill', 'none')
  line.setAttribute('d', path)
  svg.append(line)
  label.append(svg)

  return label
}

/**
 * Hide the count if it displaces the timestamp, native links or action buttons.
 * @param root - Post or user cell.
 * @param anchor - Native timestamp or account link.
 * @param host - Horizontal metadata row.
 * @param count - Detached follower count.
 */
function fitCount(
  root: Element,
  anchor: Element,
  host: Element,
  count: HTMLElement,
) {
  const links = [
    ...host.querySelectorAll('a,time,[data-testid="UserFollowIndicator"]'),
  ]
  const widths = links.map(link => link.getBoundingClientRect().width)
  const height = host.clientHeight

  host.append(count)
  const box = count.getBoundingClientRect()
  const clock = anchor.getBoundingClientRect()
  const button = root
    .querySelector('button[data-testid$="follow"]')
    ?.getBoundingClientRect()

  if (
    host.clientHeight > height
    || box.left < clock.right
    || Math.abs(box.top + box.height / 2 - clock.top - clock.height / 2) > 4
    || box.right > root.getBoundingClientRect().right - 8
    || (button
      && box.top < button.bottom
      && box.bottom > button.top
      && box.right + 6 > button.left)
    || links.some(
      (link, index) => link.getBoundingClientRect().width < widths[index]!,
    )
    || [host, ...host.querySelectorAll('*')].some(
      // The avatar badge deliberately extends three pixels beyond its own wrapper.
      el =>
        el.clientWidth
        && el.scrollWidth > el.clientWidth
        && !el.querySelector(':scope > [data-xtk-relationship]'),
    )
  ) {
    count.style.display = 'none'
  }
}

/**
 * The redesigned hover card uses a portal with no legacy test ID.
 */
export const HOVER_CARDS =
  '[data-testid="HoverCard"],[data-testid="UserHoverCard"],[data-base-ui-portal] [data-base-ui-focusable][data-side]'

/**
 * Account rows and cards share the same link and follow controls.
 */
const CARDS = `[data-testid="UserCell"],${HOVER_CARDS}`

/**
 * Nested quotes and hover cards own their metadata independently of the outer post.
 */
const ROWS = `article,${CARDS},[data-testid="quoteTweet"],[data-slot="embedded-tweet-frame"],article [role="link"]:has([data-testid="User-Name"])`

/**
 * Include standalone profile avatars alongside identified author rows.
 */
const PROFILES =
  '[data-testid^="UserAvatar-Container-"],main a[href$="/photo"]:has(> .x-avatar)'

/**
 * Candidate roots to discover on page load and during virtual scrolling.
 */
export const ROOTS = `${ROWS},${PROFILES}`

/**
 * Resolve the nearest author surface for a changed node.
 * @param node - Mutation target.
 * @returns Owning row or standalone avatar.
 */
export function findRelationshipRoot(node: Element) {
  return node.closest(ROWS) ?? node.closest(ROOTS)
}

/**
 * Match only controls whose stable target ID agrees with the current profile.
 * @param button - Native follow control inside a verified account row.
 * @returns Confirmed direction and target, excluding pending or disabled controls.
 */
export function readFollowButton(button: Element) {
  if (button.matches(':disabled,[aria-disabled="true"],[aria-busy="true"]')) {
    return
  }

  const match = /^(\d{1,25})-(follow|unfollow)$/.exec(
    button instanceof HTMLElement ? (button.dataset['testid'] ?? '') : '',
  )

  if (match?.[1]) {
    return {
      id: match[1],
      following: match[2] === 'unfollow',
    }
  }
}

/**
 * Match the author link, excluding links in quoted posts and biographies.
 * @param root - Post, quote, account cell, hover card or profile avatar.
 * @returns Author and native insertion points.
 */
export function findRelationshipTargets(root: Element) {
  if (!(root instanceof HTMLElement)) {
    return
  }

  const profile = root.matches(PROFILES)

  if (profile && (root.clientWidth < 64 || root.closest(ROWS))) {
    return
  }

  const card = root.matches(CARDS)
  const find = (selector: string) =>
    [...root.querySelectorAll<HTMLElement>(selector)].find(
      node => node.closest(ROWS) === root,
    )
  // Modern avatars clip their contents. Mount on the positioned parent of the link.
  const link = profile ? root : find('a[href^="/"]:has(> .x-avatar)')
  const avatar = profile
    ? root
    : (find(
        '[data-testid="Tweet-User-Avatar"],[data-testid^="UserAvatar-Container-"]',
      ) ?? link?.parentElement)

  if (!avatar) {
    return
  }

  const name = card ? root : find('[data-testid="User-Name"],.x-middot-group')
  const linkedHandle = link
    ?.getAttribute('href')
    ?.match(/^\/(\w+)(?:\/photo)?\/?$/)?.[1]
    ?.toLowerCase()
  const avatarHandle =
    linkedHandle
    ?? (avatar.matches('[data-testid^="UserAvatar-Container-"]')
      ? avatar
      : avatar.querySelector<HTMLElement>(
          '[data-testid^="UserAvatar-Container-"]',
        )
    )?.dataset['testid']
      ?.slice('UserAvatar-Container-'.length)
      .toLowerCase()
  const path = name?.querySelector('a[href^="/"]')?.getAttribute('href')
  const handle = (
    profile
      ? location.pathname.split('/')[1]
      : card
        ? (avatarHandle ?? path?.match(/^\/(\w+)\/?$/)?.[1])
        : (path?.match(/^\/(\w+)\/?$/)?.[1] ?? avatarHandle)
  )?.toLowerCase()

  if (!handle || (avatarHandle && avatarHandle !== handle)) {
    return
  }

  const button = card
    ? find('button[data-testid$="-follow"],button[data-testid$="-unfollow"]')
    : undefined
  const control = button && readFollowButton(button)
  const id = avatar.dataset['userId'] ?? root.dataset['userId'] ?? control?.id

  if (profile) {
    return {
      avatar,
      handle,
      profile,
      id,
    }
  }

  const anchor = card
    ? [...root.querySelectorAll(link ? 'a' : 'a,span')].find(
        link =>
          link.textContent.trim().toLowerCase() === `@${handle}`
          && link.closest(ROWS) === root,
      )
    : (name?.querySelector('time,a[href*="/status/"]')
      ?? find('a[href*="/status/"] > time'))
  let host = card
    ? link
      ? anchor?.parentElement
      : anchor?.parentElement?.parentElement
    : name?.contains(anchor ?? null)
      ? name
      : anchor?.closest('a')?.parentElement

  while (
    host
    && host !== root
    && host !== name
    && getComputedStyle(host).flexDirection === 'column'
  ) {
    host = host.parentElement
  }

  return {
    avatar,
    handle,
    profile,
    id,
    anchor,
    host: host === root ? null : host,
  }
}

/**
 * Match a native account row without depending on the badge display preference.
 * @param row - User cell in the primary list.
 * @param users - Active viewer's snapshots.
 * @returns An account only when the avatar, handle and any available ID agree.
 */
export function readListUser(
  row: HTMLElement,
  users: ReadonlyMap<string, Relationship>,
) {
  const avatar = row.querySelector<HTMLElement>(
    '[data-testid^="UserAvatar-Container-"]',
  )
  const link =
    row.querySelector<HTMLAnchorElement>(
      'a[href^="/"]:has(.x-avatar),a[href^="/"]:has([data-testid^="UserAvatar-Container-"])',
    ) ?? row.querySelector<HTMLAnchorElement>('a[href^="/"]')
  const path = link
    ?.getAttribute('href')
    ?.match(/^\/(\w+)\/?$/)?.[1]
    ?.toLowerCase()
  const handle =
    avatar?.dataset['testid']
      ?.slice('UserAvatar-Container-'.length)
      .toLowerCase() ?? path

  if (!handle || (path && path !== handle)) {
    return
  }

  const user = users.get(handle)
  const button = row.querySelector(
    'button[data-testid$="-follow"],button[data-testid$="-unfollow"]',
  )
  const id =
    row.dataset['userId']
    ?? avatar?.dataset['userId']
    ?? (button && readFollowButton(button)?.id)

  if (user && (!id || id === user.id)) {
    return user
  }
}

/**
 * Track owned nodes separately from X markup so recycled rows are safe.
 * @returns Incremental render and cleanup operations.
 */
export function createRelationshipRenderer() {
  const handles = new Map<Element, string>()
  const rootsByHandle = new Map<string, Set<Element>>()

  /**
   * Reindex recycled rows even before their network data arrives.
   * @param root - Native author surface.
   * @param handle - New lowercase handle or undefined on removal.
   */
  function index(root: Element, handle?: string) {
    const previous = handles.get(root)

    if (previous === handle) {
      return
    }

    if (previous) {
      const roots = rootsByHandle.get(previous)

      roots?.delete(root)

      if (!roots?.size) {
        rootsByHandle.delete(previous)
      }

      handles.delete(root)
    }

    if (handle) {
      handles.set(root, handle)
      const roots = rootsByHandle.get(handle) ?? new Set<Element>()

      roots.add(root)
      rootsByHandle.set(handle, roots)
    }
  }

  const mounted = new Map<
    Element,
    { badge?: HTMLElement; count?: HTMLElement; key: string }
  >()

  /**
   * Remove only decorations owned by this content script.
   * @param root - A recycled or removed X surface.
   */
  function clear(root: Element) {
    const previous = mounted.get(root)

    const avatar = previous?.badge?.parentElement

    if (
      avatar
      && previous?.badge?.dataset['xtkTitle']
      && avatar.title === previous.badge.title
    ) {
      avatar.removeAttribute('title')
    }

    previous?.badge?.remove()
    previous?.count?.remove()
    mounted.delete(root)
  }

  /**
   * Reuse unchanged annotations while tracking X's DOM replacements.
   * @param root - Current post, account cell or profile avatar.
   * @param users - Latest public fields keyed by lowercase handle.
   * @param settings - Independent display preferences.
   * @param settings.relationshipBadges - Show known follow directions on avatars.
   * @param settings.followerCounts - Show the audience size when space allows.
   */
  function render(
    root: Element,
    users: Map<string, Relationship>,
    settings: { relationshipBadges: boolean; followerCounts: boolean },
  ) {
    const targets = findRelationshipTargets(root)

    index(root, targets?.handle)
    const user = targets && users.get(targets.handle)

    if (!targets || !user || (targets.id && targets.id !== user.id)) {
      clear(root)

      return
    }

    const { avatar, profile, anchor, host } = targets
    const kind = settings.relationshipBadges && getBadge(user)
    const followers = settings.followerCounts ? user.followers : undefined
    const background = getComputedStyle(document.body).backgroundColor
    const key = [
      user.id,
      kind,
      followers,
      activeLocale.value,
      background,
      avatar.clientWidth,
      root.clientWidth,
      anchor?.textContent,
      innerWidth,
    ].join('/')
    const old = mounted.get(root)

    if (
      old?.key === key
      && (!old.badge || old.badge.parentElement === avatar)
      && (!old.count || old.count.parentElement === host)
      && (old.count || !host || followers === undefined)
    ) {
      return
    }

    clear(root)
    let badge: HTMLElement | undefined
    let count: HTMLElement | undefined

    if (kind) {
      const { color, path } = BADGES[kind]

      badge = createLabel(i18n.t(`relationships.${kind}`), path)
      badge.dataset['xtkRelationship'] = kind
      const size = profile
        ? Math.max(22, Math.round(avatar.clientWidth * 0.22))
        : Math.min(
            18,
            Math.max(13, Math.round((avatar.clientWidth || 40) * 0.45)),
          )

      badge.style.cssText = `position:absolute;display:flex;align-items:center;justify-content:center;z-index:2;right:${profile ? '8%' : '-3px'};${profile ? 'bottom:8%' : `top:${(avatar.clientWidth || 40) - size + 3}px`};width:${size}px;height:${size}px;border-radius:50%;background:${color};color:white;box-shadow:0 0 0 1.5px ${background};pointer-events:none`
      badge.firstElementChild?.setAttribute('width', '80%')
      badge.firstElementChild?.setAttribute('height', '80%')

      // Let pointer events reach X's link and inherit the tooltip on its children.
      if (!avatar.hasAttribute('title')) {
        avatar.setAttribute('title', badge.title)
        badge.dataset['xtkTitle'] = 'true'
      }

      avatar.append(badge)
    }

    if (host && anchor && followers !== undefined) {
      const locale = activeLocale.value

      count = createLabel(
        i18n.t('relationships.total', [followers.toLocaleString(locale)]),
        'M5 7a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M2 17v-1c0-5 12-5 12 0v1M14 4a3 3 0 0 1 0 6M16 13q3 1 2 4',
      )
      count.dataset['xtkFollowers'] = ''
      count.style.cssText = `display:inline-flex;align-items:center;align-self:center;gap:4px;flex:none;margin-inline-start:7px;white-space:nowrap;font:500 12px/18px system-ui;color:${getComputedStyle(anchor).color}`
      count.append(
        followers.toLocaleString(locale, {
          notation: 'compact',
          maximumFractionDigits: 1,
        }),
      )
      fitCount(root, anchor, host, count)
    }

    mounted.set(root, { badge, count, key })
  }

  /**
   * Release detached rows or reset the entire page.
   * @param all - Clear connected rows as well when switching accounts or stopping.
   */
  function prune(all = false) {
    for (const root of handles.keys()) {
      if (all || !root.isConnected) {
        index(root)
        clear(root)
      }
    }
  }

  return {
    render,
    prune,
    rootsByHandle,
    handles,
  }
}
