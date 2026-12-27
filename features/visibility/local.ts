import * as v from 'valibot'
import { AuthorSchema, PostIdSchema } from '~/schemas/shared/identity'
import { readAuthor, readField } from '~/utils/video/entities'
import { extractPostIdFromUrl, isXUrl } from '~/utils/video/identity'
import {
  CheckSchema,
  getCheck,
  getReplyPositions,
  getReplyStatus,
  getViewerComparison,
} from './checks'
import type { Check } from './checks'
import type { Signals } from './profile'

/**
 * Per-document bounds for observations from normal browsing.
 */
export const MAX_LOCAL_CHECKS = 12
/**
 * Recheck the age on read because browsers suspend timers in inactive tabs.
 */
export const LOCAL_WINDOW_MS = 15 * 60 * 1000

/**
 * Only return observations for the requested profile and its sampled parents.
 */
export const LocalRequestSchema = v.strictObject({
  type: v.literal('read-local-visibility'),
  author: AuthorSchema,
  parents: v.pipe(v.array(PostIdSchema), v.maxLength(5)),
})

/**
 * Local timestamps are assigned by the isolated content script.
 */
export const LocalResponseSchema = v.pipe(
  v.array(
    v.object({
      at: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
      check: CheckSchema,
    }),
  ),
  v.maxLength(MAX_LOCAL_CHECKS),
)

/**
 * An observation and the source tab used to isolate unidentified viewers.
 */
export type LocalObservation = v.InferOutput<
  typeof LocalResponseSchema
>[number] & { tabId: number }

/**
 * Restrict ordinary capture to visible conversations, exact Latest searches
 * and account suggestions. Never retain partial input or arbitrary search text.
 *
 * @param href - Current X document.
 * @param request - Already issued X request.
 * @param payload - Existing response used to confirm exact autocomplete matches.
 * @returns Verified target or undefined outside eligible routes.
 */
export function findLocalTarget(
  href: unknown,
  request: URL,
  payload: unknown,
): Check | undefined {
  if (!isXUrl(href)) {
    return
  }

  const url = new URL(href)

  if (
    /^\/(?:messages|chat|i\/chat|i\/messages|settings)(?:\/|$)/i.test(
      url.pathname,
    )
  ) {
    return
  }

  if (request.pathname.endsWith('/TweetDetail')) {
    const target = extractPostIdFromUrl(href)

    if (target) {
      return {
        kind: 'thread',
        target,
      }
    }

    return
  }

  const handle = /^from:(\w{1,30})$/i
    .exec(url.searchParams.get('q') ?? '')?.[1]
    ?.toLowerCase()
  const search = url.pathname === '/search' && handle

  if (
    request.pathname.endsWith('/SearchTimeline')
    && search
    && url.searchParams.get('f') === 'live'
  ) {
    return {
      kind: 'search',
      target: search,
    }
  }

  if (!request.pathname.endsWith('/search/typeahead.json')) {
    return
  }

  const target = request.searchParams.get('q')?.replace(/^@/, '').toLowerCase()
  const users = readField(payload, 'users')

  if (
    !target
    || !v.is(AuthorSchema, target)
    || !Array.isArray(users)
    || users.length > 100
  ) {
    return
  }

  const matched = users.some(user => {
    const name = readField(user, 'screen_name') ?? readAuthor(user)

    return typeof name === 'string' && name.toLowerCase() === target
  })

  if (
    matched
    || search === target
    || url.pathname.toLowerCase() === `/${target}`
  ) {
    return {
      kind: 'search',
      target,
    }
  }
}

/**
 * Resolve marked tabs with their original target across in-page navigation.
 *
 * @param href - Initial page URL, including the opt-in fragment.
 * @returns Manual check target or the initial conversation for streamed data.
 */
export function getInitialTarget(href: unknown): Check | undefined {
  const manual = getCheck(href)

  if (manual) {
    return manual
  }

  const target = extractPostIdFromUrl(href)

  if (
    target
    && typeof href === 'string'
    && /^\/(?:\w+|i\/web)\/status\/\d+\/?$/.test(new URL(href).pathname)
  ) {
    return {
      kind: 'thread',
      target,
    }
  }
}

/**
 * Keep one bounded cache per X document. Isolate account transitions and expiry.
 *
 * @returns Operations for validated page events and local lookups.
 */
export function createLocalCache() {
  const entries = new Map<string, { at: number; check: Check }>()

  return {
    /**
     * Merge only an initial HTML observation for this same viewer and thread.
     *
     * @param check - Validated, reduced page response.
     * @param at - Observation time in milliseconds.
     * @returns Observation with any matching initial page attached.
     */
    save(check: Check, at = Date.now()) {
      const key = `${check.kind}/${check.target}`
      const previous = entries.get(key)

      if (
        previous
        && at - previous.at < LOCAL_WINDOW_MS
        && previous.check.kind === 'thread'
        && check.kind === 'thread'
        && previous.check.viewer?.viewerId === check.viewer?.viewerId
        && previous.check.initial
      ) {
        check = { ...check, initial: previous.check.initial }
      }

      entries.delete(key)
      entries.set(key, { at, check })
      const first = entries.keys().next().value

      if (first && entries.size > MAX_LOCAL_CHECKS) {
        entries.delete(first)
      }

      return check
    },
    /**
     * @param request - Requested account and parent IDs.
     * @param viewerId - Current account when identified.
     * @param now - Current time in milliseconds.
     * @returns Matching observations that have not expired.
     */
    read(
      request: v.InferOutput<typeof LocalRequestSchema>,
      viewerId?: string,
      now = Date.now(),
    ) {
      const results = []

      for (const [key, entry] of entries) {
        const { at, check } = entry

        if (now - at >= LOCAL_WINDOW_MS || at > now) {
          entries.delete(key)
          continue
        }

        if (viewerId && check.viewer && viewerId !== check.viewer.viewerId) {
          continue
        }

        if (
          check.kind === 'search'
            ? check.target === request.author.toLowerCase()
            : request.parents.includes(check.target)
        ) {
          results.push(entry)
        }
      }

      return results
    },
  }
}

/**
 * Keep the newest comparable result for each viewer and target.
 * Sorts from separate tabs must never form a single rank comparison.
 *
 * @param observations - Validated observations from this window.
 * @param samples - Authored profile samples.
 * @returns Per-viewer search coverage, direct reply presence and ordering evidence.
 */
export function summarizeLocal(
  observations: LocalObservation[],
  samples: Signals['samples'],
) {
  const groups = new Map<string, LocalObservation[]>()

  const ordered = [...observations].sort((a, b) => b.at - a.at)

  for (const entry of ordered) {
    const key = entry.check.viewer?.viewerId ?? `tab-${entry.tabId}`
    const group = groups.get(key) ?? []

    group.push(entry)
    groups.set(key, group)
  }

  return [...groups].map(([key, group]) => {
    const [first] = group
    const search = group.flatMap(({ check }) =>
      check.kind === 'search' ? [check] : [],
    )
    const suggested = search.find(
      check => check.suggested !== undefined,
    )?.suggested
    const latest = search.find(check => check.latest)?.latest
    const posts = samples.slice(0, 20)
    const replies = samples.flatMap(({ id, parent }) => {
      if (!parent) {
        return []
      }

      const entry = group.find(
        item => item.check.kind === 'thread' && item.check.target === parent,
      )
      const check = entry?.check

      if (!entry || check?.kind !== 'thread') {
        return []
      }

      const status: ReturnType<typeof getReplyStatus> = getReplyStatus(
        check,
        id,
      )

      const positions = getReplyPositions(check, id)

      return [
        {
          id,
          status,
          positions,
          viewers: getViewerComparison(
            check,
            ordered.slice(ordered.indexOf(entry) + 1).map(row => row.check),
          ),
          check,
          visible: status !== 'checks.partial' && status !== 'checks.absent',
          comparable:
            !!positions
            || (!!check.relevance?.complete && !!check.recency?.complete),
        } as const,
      ]
    })

    return {
      key,
      viewer: first?.check.viewer?.handle,
      at: first?.at ?? 0,
      suggested,
      latest,
      hits: posts.filter(post => latest?.ids.includes(post.id)).length,
      total: posts.length,
      knownReplies: replies.filter(reply => reply.status !== 'checks.partial')
        .length,
      visibleReplies: replies.filter(reply => reply.visible).length,
      comparableReplies: replies.filter(reply => reply.comparable).length,
      replies,
    }
  })
}
