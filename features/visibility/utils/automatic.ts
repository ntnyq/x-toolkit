import * as v from 'valibot'
import { browser } from '#imports'
import {
  CHECK_ACTIONS,
  CHECK_REASONS,
  CHECK_WAITING,
  REPLY_SORT_ORDER,
  REPLY_SORTS,
} from '../constants/automatic'
import {
  AUTO_FRAGMENT,
  DEFAULT_SAMPLE_LIMITS,
  MAX_REPLY_SAMPLES,
  MAX_RESULTS,
  VISIBILITY_MESSAGES,
} from '../constants/checks'
import { CheckSchema } from './checks'
import { createSignalsSchema, SnapshotSchema } from './profile'
import type { Action, AutomaticReport, Reason, Snapshot } from '../types'

/**
 * Validate both form submissions and previously saved counts.
 */
export const SampleLimitsSchema = v.strictObject({
  posts: v.pipe(
    v.number(),
    v.integer(),
    v.minValue(1),
    v.maxValue(MAX_RESULTS),
  ),
  replies: v.pipe(
    v.number(),
    v.integer(),
    v.minValue(1),
    v.maxValue(MAX_REPLY_SAMPLES),
  ),
})

/**
 * Reject malformed observations before adding them to the report.
 */
const ResponseSchema = v.object({
  status: v.picklist([
    CHECK_WAITING,
    CHECK_REASONS.interrupted,
    CHECK_REASONS.login,
  ]),
  snapshot: v.nullish(
    v.object({
      ...SnapshotSchema.entries,
      signals: createSignalsSchema(MAX_RESULTS),
    }),
  ),
  check: v.nullish(CheckSchema),
  scrollTop: v.optional(v.number()),
})

/**
 * Collect fresh X responses in successive inactive tabs owned by this report.
 * @param snapshot - Validated profile opened by the user.
 * @param signal - Cancellation on stop, profile replacement or report closure.
 * @param progress - Current timeline and optional parent post.
 * @param limits - Independent search and direct reply sample counts.
 * @param windowId - Window containing the initiating profile, if supplied.
 * @returns Evidence for this run only, with a reason for each incomplete step.
 */
export async function runAutomatic(
  snapshot: Snapshot,
  signal: AbortSignal,
  progress: (action: Action, parent?: string) => void,
  limits = DEFAULT_SAMPLE_LIMITS,
  windowId?: number,
) {
  const author = snapshot.author.toLowerCase()
  const report: AutomaticReport = {
    samples: [],
    replies: [],
    limits: v.parse(SampleLimitsSchema, limits),
    threads: [],
    issues: [],
  }
  const samples = new Map<string, Snapshot['signals']['samples'][number]>()
  const stalled = new Set<Action>()
  let isStopped = !!snapshot.signals.protected
  let viewerId: string | undefined

  // A size of -1 means the page is alive but has not supplied the requested list.
  // Only verified observations advance the pagination timer.
  function collect(
    { status, check, snapshot: page }: v.InferOutput<typeof ResponseSchema>,
    action: Action,
    parent?: string,
  ): number | 'done' | Reason {
    if (status !== CHECK_WAITING) {
      return status
    }

    if (action === CHECK_ACTIONS.profile || action === CHECK_ACTIONS.replies) {
      if (!page) {
        return -1
      }

      if (page.signals.protected) {
        return CHECK_REASONS.private
      }

      if (
        page.userId !== snapshot.userId
        || page.author.toLowerCase() !== author
      ) {
        return CHECK_REASONS.identity
      }

      const posts = page.signals.samples

      for (const sample of posts) {
        // A rendered timestamp alone must not erase a captured parent ID.
        const previous = samples.get(sample.id)

        samples.set(sample.id, {
          ...previous,
          ...sample,
          parent: sample.parent ?? previous?.parent,
        })
      }

      if (
        posts.length >= MAX_RESULTS
        || (action === CHECK_ACTIONS.profile
          ? posts.length >= report.limits.posts
          : samples.size >= report.limits.posts
            && new Set(
              posts.flatMap(post => (post.parent ? [post.parent] : [])),
            ).size >= report.limits.replies)
      ) {
        return 'done'
      }

      return samples.size
    }

    if (!check || check.target !== (parent ?? author)) {
      return -1
    }

    if (check.viewer && viewerId && check.viewer.viewerId !== viewerId) {
      return CHECK_REASONS.identity
    }

    viewerId ??= check.viewer?.viewerId

    if (action === CHECK_ACTIONS.search || action === CHECK_ACTIONS.suggest) {
      if (check.kind !== 'search') {
        return -1
      }

      report.search = check

      if (action === CHECK_ACTIONS.suggest) {
        return check.suggested === undefined ? -1 : 'done'
      }

      if (!check.latest) {
        return -1
      }

      const { ids, complete } = check.latest

      return complete || report.samples.every(item => ids.includes(item.id))
        ? 'done'
        : ids.length
    }

    if (check.kind !== 'thread') {
      return -1
    }

    const index = report.threads.findIndex(item => item.target === parent)

    if (index === -1) {
      report.threads.push(check)
    } else {
      // A direct sort navigation starts a fresh document without the first order.
      const previous = report.threads[index]!

      report.threads[index] = {
        ...check,
        viewer: check.viewer ?? previous.viewer,
        relevance:
          action === REPLY_SORTS.recency
            ? (previous.relevance ?? check.relevance)
            : (check.relevance ?? previous.relevance),
        recency: check.recency ?? previous.recency,
      }
    }

    const result = check[action]

    if (!result) {
      return -1
    }

    if (
      result.complete
      || result.countMatched
      || result.diagnostics?.pagination === 'end'
    ) {
      return 'done'
    }

    return result.ids.length
  }

  // A single tab per route keeps the user's tabs and their scroll positions untouched.
  async function visit(
    path: string,
    actions: readonly Action[],
    parent?: string,
  ) {
    if (isStopped || signal.aborted) {
      return
    }

    let tabId: number | undefined
    let action = actions[0]!
    const issue = (reason: Reason) =>
      report.issues.push({ action, parent, reason })
    const release = () => {
      const id = tabId

      tabId = undefined

      if (id !== undefined) {
        return browser.tabs.remove(id).catch(() => undefined)
      }
    }
    const onActivated = ({ tabId: id }: { tabId: number }) => {
      if (tabId === id) {
        tabId = undefined
        isStopped = true
        issue(CHECK_REASONS.interrupted)
      }
    }

    try {
      progress(action, parent)
      const tab = await browser.tabs.create({
        active: false,
        ...(windowId === undefined ? {} : { windowId }),
        url: `https://x.com/${path}${AUTO_FRAGMENT}`,
      })

      if (tab.id === undefined || tab.active) {
        isStopped = true
        issue(CHECK_REASONS.interrupted)

        return
      }

      tabId = tab.id
      browser.tabs.onActivated.addListener(onActivated)
      signal.addEventListener('abort', release, { once: true })

      if (signal.aborted) {
        return
      }

      await browser.tabs.update(tabId, { muted: true }).catch(() => undefined)

      for (action of actions) {
        if (isStopped || signal.aborted || tabId === undefined) {
          return
        }

        if (action !== actions[0]) {
          progress(action, parent)
        }

        // Stop after five seconds without new IDs or scroll progress, or at the hard deadline.
        const deadline =
          Date.now() + (action === CHECK_ACTIONS.suggest ? 8000 : 30000)
        let lastSize = -1
        let maxScroll = 0
        let lastChange = Date.now()
        let hasReceivedResponse = false
        let hasRetriedSort = false

        while (true) {
          await new Promise(resolve => setTimeout(resolve, 750))

          if (signal.aborted || tabId === undefined) {
            return
          }

          const current = await browser.tabs.get(tabId)

          if (current.active || current.windowId !== tab.windowId) {
            tabId = undefined
            isStopped = true
            issue(CHECK_REASONS.interrupted)

            return
          }

          if (signal.aborted || tabId === undefined) {
            return
          }

          const raw = await browser.tabs
            .sendMessage(
              tabId,
              { type: VISIBILITY_MESSAGES.advance, author, parent, action },
              { frameId: 0 },
            )
            .catch(() => undefined)

          if (signal.aborted || tabId === undefined) {
            return
          }

          const parsed = v.safeParse(ResponseSchema, raw)

          if (parsed.success) {
            const size = collect(parsed.output, action, parent)

            if (size === 'done') {
              break
            }

            if (typeof size === 'string') {
              isStopped = true
              issue(size)

              return
            }

            // Give the menu five seconds before requesting X's chronological view directly.
            if (
              action === REPLY_SORTS.recency
              && parent
              && !hasRetriedSort
              && size < 0
              && Date.now() - lastChange >= 5000
            ) {
              hasRetriedSort = true
              await browser.tabs.update(tabId, {
                url: `https://x.com/i/status/${parent}?sort_replies=recency${AUTO_FRAGMENT}`,
              })
              continue
            }

            hasReceivedResponse = true

            if (size >= MAX_RESULTS) {
              issue(CHECK_REASONS.limited)
              break
            }

            // Long conversations can span several viewports before a new cursor is requested.
            const scroll = parsed.output.scrollTop ?? 0

            if (size !== lastSize || (size >= 0 && scroll > maxScroll)) {
              maxScroll = Math.max(maxScroll, scroll)
              lastSize = size
              lastChange = Date.now()
            } else if (size >= 0 && Date.now() - lastChange >= 5000) {
              if (
                action === CHECK_ACTIONS.profile
                || action === CHECK_ACTIONS.replies
              ) {
                // The combined profile and replies sample may still reach both limits.
                stalled.add(action)
              } else {
                issue(CHECK_REASONS.stalled)
              }

              break
            }
          }

          if (Date.now() >= deadline) {
            issue(
              hasReceivedResponse && action === CHECK_ACTIONS.suggest
                ? CHECK_REASONS.noSuggestion
                : hasReceivedResponse
                    && (action === REPLY_SORTS.relevance
                      || action === REPLY_SORTS.recency)
                    && lastSize < 0
                  ? CHECK_REASONS.noSort
                  : CHECK_REASONS.timeout,
            )
            break
          }
        }
      }
    } catch {
      if (!signal.aborted) {
        issue(CHECK_REASONS.interrupted)
      }
    } finally {
      browser.tabs.onActivated.removeListener(onActivated)
      signal.removeEventListener('abort', release)
      await release()
    }
  }

  await visit(author, [CHECK_ACTIONS.profile])
  await visit(`${author}/with_replies`, [CHECK_ACTIONS.replies])

  if (isStopped || signal.aborted) {
    return report
  }

  for (const item of snapshot.signals.samples) {
    if (!samples.has(item.id)) {
      samples.set(item.id, item)
    }
  }

  // Decimal snowflakes can exceed Number precision. Sort before bounding the combined sample.
  const ordered = [...samples.values()].sort(
    (a, b) => b.id.length - a.id.length || b.id.localeCompare(a.id),
  )

  report.samples = ordered.slice(0, report.limits.posts)
  const parents = new Set<string>()

  for (const { id, parent } of ordered) {
    if (!parent || parents.has(parent)) {
      continue
    }

    parents.add(parent)
    report.replies.push({ id, parent })

    if (parents.size === report.limits.replies) {
      break
    }
  }

  if (
    report.samples.length
    && report.samples.length < report.limits.posts
    && stalled.has(CHECK_ACTIONS.profile)
  ) {
    report.issues.push({
      action: CHECK_ACTIONS.profile,
      reason: CHECK_REASONS.stalled,
    })
  }

  if (
    parents.size
    && parents.size < report.limits.replies
    && stalled.has(CHECK_ACTIONS.replies)
  ) {
    report.issues.push({
      action: CHECK_ACTIONS.replies,
      reason: CHECK_REASONS.stalled,
    })
  }

  if (!report.samples.length) {
    report.issues.push({
      action: CHECK_ACTIONS.profile,
      reason: CHECK_REASONS.noPosts,
    })
  }

  if (!parents.size) {
    report.issues.push({
      action: CHECK_ACTIONS.replies,
      reason: CHECK_REASONS.noReplies,
    })
  }

  await visit(`search?q=from%3A${author}&f=live`, [
    CHECK_ACTIONS.search,
    CHECK_ACTIONS.suggest,
  ])

  for (const parent of parents) {
    await visit(`i/status/${parent}`, REPLY_SORT_ORDER, parent)
  }

  return report
}
