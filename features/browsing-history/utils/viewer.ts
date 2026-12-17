import * as v from 'valibot'
import { ViewerSchema } from '~/schemas/browsing-history/model'
import { isRecord } from '~/utils/isRecord'
import { extractPostIdFromUrl, isXUrl } from '~/utils/video/identity'
import type { Viewer, Visit } from '~/schemas/browsing-history/model'

/**
 * Reads only the public user ID and handle from the page's existing user directory.
 */
export function findViewer(state: unknown) {
  if (!isRecord(state) || !isRecord(state['session'])) {
    return
  }

  const viewerId = state['session']['user_id']
  const entities = state['entities']

  if (typeof viewerId !== 'string' || !isRecord(entities)) {
    return
  }

  const users = entities['users']

  if (!isRecord(users) || !isRecord(users['entities'])) {
    return
  }

  const profile = users['entities'][viewerId]

  if (!isRecord(profile)) {
    return
  }

  const parsed = v.safeParse(ViewerSchema, {
    viewerId,
    handle: profile['screen_name'],
  })

  if (parsed.success) {
    return parsed.output
  }
}

/**
 * Matches the signed-in navigation, never a timeline avatar or the visited profile.
 */
export function readViewer(identity?: Viewer) {
  const switcher = document.querySelector<HTMLElement>(
    '[data-testid="SideNav_AccountSwitcher_Button"]',
  )
  const profile = document.querySelector<HTMLElement>(
    'a[data-testid="AppTabBar_Profile_Link"]',
  )
  const handle = profile?.getAttribute('href')?.match(/^\/(\w{1,30})\/?$/)?.[1]

  if (!handle || !switcher) {
    return
  }

  const avatar = switcher
    .querySelector<HTMLElement>('[data-testid^="UserAvatar-Container-"]')
    ?.dataset['testid']?.slice('UserAvatar-Container-'.length)

  if (avatar && avatar.toLowerCase() !== handle.toLowerCase()) {
    return
  }

  const id = switcher.dataset['userId'] ?? profile?.dataset['userId']

  if (
    identity
    && (identity.handle.toLowerCase() !== handle.toLowerCase()
      || (id && identity.viewerId !== id))
  ) {
    return
  }

  const result = v.safeParse(ViewerSchema, {
    handle,
    viewerId: id ?? identity?.viewerId,
  })

  if (result.success) {
    return result.output
  }
}

/**
 * Allows only public timeline routes, without persisting a path or query.
 */
export function getSource(url?: string): Visit['source'] | undefined {
  if (!isXUrl(url)) {
    return
  }

  let path: string

  try {
    path = decodeURIComponent(new URL(url).pathname).replaceAll(/\/{2,}/g, '/')
  } catch {
    return
  }

  if (
    /^\/(?:i\/)?(?:messages|chat|direct_messages|dm|settings|account|login|logout|compose)(?:\/|$)/i.test(
      path,
    )
  ) {
    return
  }

  if (extractPostIdFromUrl(url)) {
    return 'detail'
  }

  if (/^\/(?:home)?\/?$/.test(path)) {
    return 'home'
  }

  if (/^\/(?:notifications|explore|bookmarks|i)(?:\/|$)/i.test(path)) {
    return 'other'
  }

  if (path === '/search') {
    return 'search'
  }

  if (/^\/\w+(?:\/(?:media|with_replies))?\/?$/.test(path)) {
    return 'profile'
  }

  return 'other'
}
