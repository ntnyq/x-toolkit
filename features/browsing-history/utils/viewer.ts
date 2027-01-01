import * as v from 'valibot'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { readAuthor, readField } from '~/utils/video/entities'
import { extractPostIdFromUrl, isPostId, isXUrl } from '~/utils/video/identity'
import type { Visit } from '~/schemas/browsing-history/model'
import type { Viewer } from '~/schemas/shared/viewer'

/**
 * Keeps only the public ID and handle, rejecting rounded numeric IDs and
 * profiles that disagree with the session's user directory key.
 *
 * @param profile - Signed-in user from page state or a viewer response.
 * @param sessionId - Expected ID when reading the keyed user directory.
 * @returns Validated account fields when both are available.
 */
function parseViewer(profile: unknown, sessionId?: string) {
  const viewerId =
    readField(profile, 'rest_id') ?? readField(profile, 'id_str') ?? sessionId

  if (sessionId && sessionId !== viewerId) {
    return
  }

  const parsed = v.safeParse(ViewerSchema, {
    viewerId,
    handle: readField(profile, 'screen_name') ?? readAuthor(profile),
  })

  if (parsed.success) {
    return parsed.output
  }
}

/**
 * Reads the signed-in account from X's initial user directory.
 *
 * @param state - Initial state exposed by the current document.
 * @returns Only the profile keyed by the current session's ID.
 */
export function findViewer(state: unknown) {
  const id = readField(state, 'session', 'user_id')
  const viewerId = Number.isSafeInteger(id) ? String(id) : id

  if (isPostId(viewerId)) {
    return parseViewer(
      readField(state, 'entities', 'users', 'entities', viewerId),
      viewerId,
    )
  }
}

/**
 * Reads the explicit viewer field shared by streamed results and Viewer requests.
 *
 * @param payload - GraphQL result, which may also contain a visited profile.
 * @returns The signed-in account when its public ID and handle are valid.
 */
export function findGraphqlViewer(payload: unknown) {
  const viewer = readField(payload, 'data', 'viewer')

  return parseViewer(
    readField(viewer, 'user_results', 'result')
      ?? readField(viewer, 'user_result', 'result'),
  )
}

/**
 * Extracts only the signed-in user from an existing account response.
 *
 * @param path - Path of the observed X API response.
 * @param payload - Parsed response body from the page.
 * @returns The viewer when the operation and user fields match.
 */
export function findResponseViewer(path: string, payload: unknown) {
  if (/^\/(?:i\/api\/)?graphql\/[^/]+\/Viewer$/.test(path)) {
    return findGraphqlViewer(payload)
  }

  if (/^\/(?:i\/api\/)?1\.1\/account\/verify_credentials\.json$/.test(path)) {
    return parseViewer(payload)
  }
}

/**
 * Cross-checks account data with the signed-in navigation on every read.
 *
 * @param identity - Account reported by the current page, if available.
 * @returns A viewer only when all available navigation signals agree.
 */
export function readViewer(identity?: Viewer) {
  const switcher = document.querySelector<HTMLElement>(
    '[data-testid="SideNav_AccountSwitcher_Button"]',
  )
  // The redesigned navigation has no test IDs or enclosing header.
  // Scope the known handle to the navigation containing Home, outside posts.
  const profile =
    document.querySelector<HTMLElement>(
      'a[data-testid="AppTabBar_Profile_Link"]',
    )
    ?? (identity
      && document.querySelector<HTMLElement>(
        `:is(nav, [role="navigation"]):has(a[href="/home"]) a[href="/${identity.handle}" i]`,
      ))
  const link = profile
    ?.getAttribute('href')
    ?.match(/^\/(\w{1,30})\/?(?:[?#].*)?$/)?.[1]
  const avatar = switcher
    ?.querySelector<HTMLElement>('[data-testid^="UserAvatar-Container-"]')
    ?.dataset['testid']?.slice('UserAvatar-Container-'.length)
  const handle = link ?? avatar
  const switcherId = switcher?.dataset['userId']
  const profileId = profile?.dataset['userId']

  // Compact navigation can omit one control. Require a matching page identity
  // in that case, and reject partially updated controls during account switches.
  if (
    !handle
    || (profile && !link)
    || (!identity && (!switcher || !link))
    || (avatar && avatar.toLowerCase() !== handle.toLowerCase())
    || (identity && identity.handle.toLowerCase() !== handle.toLowerCase())
    || (switcherId && profileId && switcherId !== profileId)
  ) {
    return
  }

  const viewerId = switcherId ?? profileId ?? identity?.viewerId

  if (identity && identity.viewerId !== viewerId) {
    return
  }

  const result = v.safeParse(ViewerSchema, { handle, viewerId })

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
