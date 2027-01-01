import {
  CIRCLE_FRAGMENT,
  CIRCLE_SOURCES,
} from '~/schemas/interaction-circle/model'
import type { CircleSource } from '~/schemas/interaction-circle/model'

/**
 * @param hash - Initial fragment on a temporary X tab.
 * @returns The source only for a correctly formatted scan marker.
 */
export function findCircleSource(hash?: string) {
  if (!hash?.startsWith(CIRCLE_FRAGMENT)) {
    return
  }

  const [name, id, ...extra] = hash.slice(CIRCLE_FRAGMENT.length).split('/')

  if (
    !id
    || extra.length
    || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
  ) {
    return
  }

  return name === 'profile'
    ? name
    : CIRCLE_SOURCES.find(source => source === name)
}
/**
 * @param source - Route selected by the scheduler.
 * @param handle - Validated owner or participant screen name.
 * @param runId - Random identifier shared only by this scan's tabs.
 * @returns Exact navigation target used for tab ownership checks.
 */
export function getCircleUrl(
  source: CircleSource | 'profile',
  handle: string,
  runId: string,
) {
  const paths = {
    profile: handle,
    posts: handle,
    replies: `${handle}/with_replies`,
    reposts: `${handle}/reposts`,
    mentions: 'notifications/mentions',
    notifications: 'notifications',
  }

  return `https://x.com/${paths[source]}${CIRCLE_FRAGMENT}${source}/${runId}`
}
