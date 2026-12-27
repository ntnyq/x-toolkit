import * as v from 'valibot'
import { browser } from '#imports'
import { readSnapshots, updateSnapshot } from './followingStore'
import {
  UNFOLLOW_FRAGMENT,
  UNFOLLOW_LIMIT,
  UnfollowRequestSchema,
} from './unfollow'
import type { Member } from './following'
import type { FollowingSnapshot, UnfollowOperation } from './followingStore'

/**
 * Serialize settings writes with the final eligibility check and native click.
 */
export const FOLLOWING_WRITE_LOCK = 'xtk-following-write'

/**
 * Immutable identifiers displayed in the confirmation sheet.
 */
export type UnfollowTarget = Pick<Member, 'id' | 'handle'>

/**
 * Reject changed snapshots, renamed accounts and newly protected IDs.
 * @param account - Account reviewed by the user.
 * @param latest - Current database record.
 * @param target - Confirmed target.
 * @returns Whether the account still qualifies for this batch.
 */
export function canUnfollow(
  account: FollowingSnapshot,
  latest: FollowingSnapshot | undefined,
  target: UnfollowTarget,
) {
  return (
    latest?.viewerId === account.viewerId
    && latest.handle === account.handle
    && latest.at === account.at
    && target.id !== account.viewerId
    && !latest.allowed.some(item => item.id === target.id)
    && latest.members.some(
      item =>
        item.id === target.id
        && item.handle === target.handle
        && item.status === 'outgoing',
    )
    && !latest.operations?.some(
      item =>
        item.id === target.id
        && item.at >= latest.at
        && (item.outcome === 'success' || item.outcome === 'unconfirmed'),
    )
  )
}

/**
 * Run exactly the reviewed targets, never retrying a write or overlapping tabs.
 * @param account - Last complete snapshot at confirmation.
 * @param targets - Frozen list in review order.
 * @param signal - Stop before the next write, allowing submitted requests to settle.
 * @param isPaused - Suspend before starting or committing another target.
 * @param onResult - Report each persisted outcome.
 */
export async function runUnfollow(
  account: FollowingSnapshot,
  targets: UnfollowTarget[],
  signal: AbortSignal,
  isPaused: () => boolean,
  onResult: (entry: UnfollowOperation) => void,
) {
  if (
    !targets.length
    || targets.length > UNFOLLOW_LIMIT
    || new Set(targets.map(item => item.id)).size !== targets.length
    || targets.some(item => !canUnfollow(account, account, item))
    || browser.extension?.inIncognitoContext
  ) {
    throw new Error('Invalid batch')
  }

  await navigator.locks.request(
    'xtk-unfollow',
    { ifAvailable: true },
    async lock => {
      if (!lock) {
        throw new Error('Batch active')
      }

      for (const target of targets) {
        while (!signal.aborted) {
          if (isPaused()) {
            await waitForPoll()
            continue
          }

          const entry = await runTarget(account, target, signal, isPaused)

          if (!entry) {
            continue
          }

          await updateSnapshot(account.viewerId, entry)
          onResult(entry)

          if (entry.outcome !== 'success' && entry.outcome !== 'skipped') {
            return
          }

          break
        }

        if (signal.aborted) {
          return
        }
      }
    },
  )
}

/**
 * Space native page readiness checks by 400 milliseconds.
 * @returns A timer for the next poll.
 */
function waitForPoll() {
  return new Promise(resolve => setTimeout(resolve, 400))
}

/**
 * Restart profile verification on resume, never replaying a submitted action.
 * @param account - Reviewed account.
 * @param target - One confirmed user.
 * @param signal - Cancellation before submission.
 * @param isPaused - Whether to discard this unsubmitted profile.
 * @returns A durable outcome, or no entry when interrupted before submission.
 */
async function runTarget(
  account: FollowingSnapshot,
  target: UnfollowTarget,
  signal: AbortSignal,
  isPaused: () => boolean,
): Promise<UnfollowOperation | undefined> {
  const { id, handle } = target
  const viewer = { viewerId: account.viewerId, handle: account.handle }
  const token = crypto.randomUUID()
  const request = v.parse(UnfollowRequestSchema, {
    viewer,
    id,
    handle,
    token,
    type: 'unfollow',
    phase: 'prepare',
  })
  const url = `https://x.com/${handle}${UNFOLLOW_FRAGMENT}${token}`
  const entry: UnfollowOperation = {
    id,
    handle,
    token,
    at: Date.now(),
    outcome: 'failed',
  }
  const eligible = async () =>
    canUnfollow(
      account,
      (await readSnapshots()).find(item => item.viewerId === account.viewerId),
      target,
    )

  if (!(await eligible())) {
    return {
      ...entry,
      outcome: 'skipped',
    }
  }

  const interrupted = () => signal.aborted || isPaused()

  if (interrupted()) {
    return
  }

  let tabId: number | undefined

  try {
    const tab = await browser.tabs.create({ url, active: false })
    const idOfTab = tab.id

    if (idOfTab === undefined) {
      return entry
    }

    tabId = idOfTab
    const send = (phase: typeof request.phase) =>
      browser.tabs.sendMessage(idOfTab, { ...request, phase }).catch(() => null)
    // Allow thirty seconds each for profile readiness and native acknowledgement.
    const deadline = Date.now() + 30000

    while (Date.now() < deadline) {
      await waitForPoll()

      if (interrupted()) {
        return
      }

      const current = await browser.tabs.get(tabId)

      if (current.url && current.url !== url && current.status === 'complete') {
        return entry
      }

      const reply = await send('prepare')

      if (reply === 'failed' || reply === 'limited') {
        return {
          ...entry,
          outcome: reply,
        }
      }

      if (reply !== 'ready') {
        continue
      }

      const result = await navigator.locks.request(
        FOLLOWING_WRITE_LOCK,
        async () => {
          if (!(await eligible())) {
            return 'skipped' as const
          }

          if (interrupted()) {
            return
          }

          // Persist before dispatch so closing settings cannot erase an in-flight write.
          entry.at = Date.now()
          entry.outcome = 'unconfirmed'
          await updateSnapshot(account.viewerId, entry)

          if (interrupted()) {
            await updateSnapshot(account.viewerId, {
              ...entry,
              outcome: 'skipped',
            })

            return
          }

          const response = await send('commit')

          if (response === 'failed' || response === 'limited') {
            return response as 'failed' | 'limited'
          }

          return 'unconfirmed' as const
        },
      )

      if (!result) {
        return
      }

      if (result !== 'unconfirmed') {
        return {
          ...entry,
          outcome: result,
        }
      }

      const resultDeadline = Date.now() + 30000

      while (Date.now() < resultDeadline) {
        await waitForPoll()
        const outcome = await send('result')

        if (v.is(v.picklist(['success', 'limited', 'failed']), outcome)) {
          return {
            ...entry,
            outcome,
          }
        }

        if (outcome !== 'wait') {
          break
        }
      }

      return entry
    }
  } catch {
    // Preserve an uncertain result when the tab disappears after dispatch.
  } finally {
    if (
      tabId !== undefined
      && (await browser.tabs
        .sendMessage(tabId, { ...request, phase: 'check' })
        .catch(() => false)) === true
    ) {
      await browser.tabs.remove(tabId).catch(() => {})
    }
  }

  return entry
}
