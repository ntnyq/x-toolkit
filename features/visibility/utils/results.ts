import { getReplyPositions, getReplyStatus } from './checks'
import type { ReplyResult } from '../types'
import type { Check, Results } from './checks'
import type { Signals } from './profile'

/**
 * @param check - Both orders observed for a single parent conversation.
 * @param id - Sampled direct reply ID.
 * @returns Evidence common to local and automatic reply details.
 */
export function getReplyResult(
  check: Extract<Check, { kind: 'thread' }>,
  id: string,
) {
  const status: ReturnType<typeof getReplyStatus> = getReplyStatus(check, id)
  const positions = getReplyPositions(check, id)

  return {
    id,
    check,
    status,
    positions,
    visible: status !== 'checks.partial' && status !== 'checks.absent',
    comparable:
      !!positions || (!!check.relevance?.complete && !!check.recency?.complete),
  } as const
}

/**
 * @template T - Reply details retained for each mode, including sources or viewer comparisons.
 * @param posts - Search sample already bounded by the caller's check mode.
 * @param latest - Latest results when observed, including a confirmed empty list.
 * @param replies - Replies matched to observations of their parent conversations.
 * @returns Search coverage and reply counts excluding inconclusive misses.
 */
export function summarizeResults<T extends ReplyResult>(
  posts: Signals['samples'],
  latest: Results | undefined,
  replies: T[],
) {
  return {
    latest,
    hits: posts.filter(post => latest?.ids.includes(post.id)).length,
    total: posts.length,
    knownReplies: replies.filter(reply => reply.status !== 'checks.partial')
      .length,
    visibleReplies: replies.filter(reply => reply.visible).length,
    comparableReplies: replies.filter(reply => reply.comparable).length,
    replies,
  }
}
