import * as v from 'valibot'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { SYNC_FRAGMENT } from '../constants/sync'
import { CursorSchema } from './following'

/**
 * Only advance the signed-in owner's native list from its observed bottom cursor.
 */
export const ContinuationSchema = v.strictObject({
  viewer: ViewerSchema,
  from: CursorSchema,
  next: CursorSchema,
})

/**
 * One transition from the fresh first page to the saved position.
 */
export type Continuation = v.InferOutput<typeof ContinuationSchema>

/**
 * Substitute only the cursor on an existing native GET for the same account.
 * @param input - Original page request URL.
 * @param continuation - Expected fresh cursor and saved continuation.
 * @returns A same-origin request URL, or undefined for unrelated or malformed requests.
 */
export function getContinuationUrl(input: string, continuation: Continuation) {
  try {
    const url = new URL(input, location.href)

    if (
      !['https://x.com', 'https://api.x.com'].includes(url.origin)
      || url.username
      || url.password
      || !/^\/(?:i\/api\/)?graphql\/[\w-]+\/Following$/.test(url.pathname)
      || url.searchParams.getAll('variables').length !== 1
    ) {
      return
    }

    const variables = JSON.parse(url.searchParams.get('variables') ?? '')

    if (
      variables?.userId !== continuation.viewer.viewerId
      || variables.cursor !== continuation.from
    ) {
      return
    }

    variables.cursor = continuation.next
    url.searchParams.set('variables', JSON.stringify(variables))

    return url.href
  } catch {
    return undefined
  }
}

/**
 * Arm a single continuation in a dedicated sync document. No request is created
 * and authentication headers remain under the control of the native page.
 * @returns A URL selector scoped to this document, absent on ordinary pages.
 */
export function observeContinuation() {
  if (
    location.origin !== 'https://x.com'
    || location.hash !== SYNC_FRAGMENT
    || !/^\/\w+\/following$/.test(location.pathname)
  ) {
    return
  }

  const href = location.href
  let pending: Continuation | undefined

  window.addEventListener(RELATIONSHIP_MESSAGES.continueFollowing, event => {
    const detail = (event as CustomEvent<unknown>).detail

    if (typeof detail !== 'string' || location.href !== href) {
      return
    }

    try {
      const value = v.parse(ContinuationSchema, JSON.parse(detail))

      if (location.pathname === `/${value.viewer.handle}/following`) {
        pending = value
      }
    } catch {
      // Ignore malformed page events.
    }
  })

  return (method: string, input: string) => {
    if (!pending || method.toUpperCase() !== 'GET' || location.href !== href) {
      return
    }

    const next = getContinuationUrl(input, pending)

    if (next) {
      pending = undefined
    }

    return next
  }
}
