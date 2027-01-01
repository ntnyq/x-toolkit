import { createDeferred } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { RELATIONSHIP_DIRECTIONS } from '../constants/directory'
import {
  UNFOLLOW_OUTCOMES,
  UNFOLLOW_PHASES,
  UNFOLLOW_RESULTS,
  UNFOLLOW_RETRY_GROUPS,
  UNFOLLOW_SIGNALS,
} from '../constants/following'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { FOLLOWING_WRITE_LOCK, UNFOLLOW_FRAGMENT } from '../constants/sync'
import { DEFAULT_UNFOLLOW_PREFERENCES } from '../constants/unfollow'
import { UnfollowPreferencesSchema } from '../schemas/unfollow'
import { UnfollowRequestSchema } from '../utils/unfollow'
import { readSnapshots, updateSnapshot } from './followingStore'
import type { UnfollowPauseReason } from '../constants/following'
import type { UnfollowPreferences } from '../schemas/unfollow'
import type {
  FollowingSnapshot,
  UnfollowOperation,
  UnfollowTarget,
} from '../types/following'

/**
 * Accept only confirmed bridge results while polling the native page.
 */
const UnfollowResultSchema = v.picklist(Object.values(UNFOLLOW_RESULTS))

/**
 * Only a result observed after submission can confirm success.
 */
const UnfollowRefusalSchema = v.picklist([
  UNFOLLOW_OUTCOMES.skipped,
  UNFOLLOW_RESULTS.failed,
  UNFOLLOW_RESULTS.limited,
])

/**
 * Reject changed snapshots, renamed accounts and newly protected IDs.
 * @param account - Account reviewed by the user.
 * @param latest - Current database record.
 * @param target - Confirmed target.
 * @param recheck - Allow an explicit history retry or a pending result in this queue to be checked again.
 * @returns Whether the account still qualifies for this batch.
 */
export function canUnfollow(
  account: FollowingSnapshot,
  latest: FollowingSnapshot | undefined,
  target: UnfollowTarget,
  recheck = false,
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
        && item.status === RELATIONSHIP_DIRECTIONS.outgoing,
    )
    && !latest.operations?.some(
      item =>
        item.id === target.id
        && item.at >= latest.at
        && (item.outcome === UNFOLLOW_RESULTS.success
          || (!recheck && item.outcome === UNFOLLOW_OUTCOMES.unconfirmed)),
    )
  )
}

/**
 * Only the latest attempt for an account can authorize a retry.
 * @param account - Selected viewer and complete local snapshot.
 * @param limit - Number of history rows displayed, including resolved attempts.
 * @returns Retryable operations still eligible for a live profile check.
 */
export function getRetryableUnfollows(
  account: FollowingSnapshot,
  limit?: number,
) {
  const seen = new Set<string>()

  return (account.operations ?? []).slice(0, limit).filter(item => {
    if (seen.has(item.id)) {
      return false
    }

    seen.add(item.id)

    return (
      UNFOLLOW_RETRY_GROUPS.some(group => group.outcome === item.outcome)
      && canUnfollow(account, account, item, true)
    )
  })
}

/**
 * Batch-specific policy and optional progress notifications.
 */
interface BatchOptions {
  /**
   * Bind pending and final outcomes to the reviewed queue.
   */
  batchId?: string
  /**
   * IDs with an unresolved outcome in the same durable batch.
   */
  recheckIds?: ReadonlySet<string>
  /**
   * The worker validated this new queue against the selected history tokens.
   * History retries append outcomes instead of replacing a pending slot.
   */
  historyRetry?: boolean
  /**
   * A rate limit on this batch’s last profile must pause subsequent batches.
   */
  hasMore?: boolean
  /**
   * Earliest time to open the first remaining profile after recovery, in epoch milliseconds.
   */
  nextAllowedAt?: number
  /**
   * Preferences captured at confirmation.
   * @default DEFAULT_UNFOLLOW_PREFERENCES
   */
  preferences?: UnfollowPreferences
  /**
   * Show the time left until the next profile can open.
   */
  onCountdown?: (seconds: number) => void
  /**
   * Pause the owner until the user explicitly resumes.
   */
  onLimited?: () => void
}

/**
 * Run exactly the reviewed targets, requiring a fresh profile before each write.
 * @param account - Last complete snapshot at confirmation.
 * @param targets - Frozen list in review order.
 * @param signal - Stop before the next write, allowing submitted requests to settle.
 * @param isPaused - Suspend before starting or committing another target.
 * @param onResult - Report each persisted outcome.
 * @param options - Pacing and user interface callbacks.
 * @returns Completion status, or the reason to pause without discarding the queue.
 */
export async function runUnfollow(
  account: FollowingSnapshot,
  targets: UnfollowTarget[],
  signal: AbortSignal,
  isPaused: () => boolean,
  onResult: (entry: UnfollowOperation) => void,
  options: BatchOptions = {},
): Promise<boolean | UnfollowPauseReason> {
  const preferences = v.parse(
    UnfollowPreferencesSchema,
    options.preferences ?? DEFAULT_UNFOLLOW_PREFERENCES,
  )

  const historyRetry = Boolean(options.batchId && options.historyRetry)

  if (
    !targets.length
    || targets.length > preferences.limit
    || new Set(targets.map(item => item.id)).size !== targets.length
    || targets.some(
      item =>
        (!options.batchId || !options.recheckIds?.has(item.id))
        && !canUnfollow(account, account, item, historyRetry),
    )
    || browser.extension?.inIncognitoContext
  ) {
    throw new Error('Invalid batch')
  }

  return navigator.locks.request(
    'xtk-unfollow',
    { ifAvailable: true },
    async (lock): Promise<boolean | UnfollowPauseReason> => {
      if (!lock) {
        throw new Error('Batch active')
      }

      for (const [index, target] of targets.entries()) {
        const recheck = Boolean(
          options.batchId && options.recheckIds?.has(target.id),
        )
        const deadline =
          index > 0
            ? Date.now() + preferences.intervalSeconds * 1000
            : options.nextAllowedAt

        if (deadline !== undefined) {
          while (!signal.aborted && Date.now() < deadline) {
            if (!isPaused() && isOffline()) {
              return UNFOLLOW_SIGNALS.network
            }

            const remaining = deadline - Date.now()

            options.onCountdown?.(Math.ceil(remaining / 1000))
            await waitForPoll(remaining)
          }

          options.onCountdown?.(0)
        }

        while (!signal.aborted) {
          if (isPaused()) {
            await waitForPoll()
            continue
          }

          let detached = false
          const result = await runTarget(
            account,
            target,
            signal,
            isPaused,
            preferences,
            () => {
              detached = true
            },
            options.batchId,
            recheck,
            historyRetry,
          )

          if (!result) {
            if (detached) {
              return false
            }

            continue
          }

          if (result === UNFOLLOW_SIGNALS.viewerChanged) {
            return false
          }

          if (typeof result === 'string') {
            // No native submission was made. Leave the cursor on this target.
            return detached || signal.aborted ? false : result
          }

          const { pauseReason, ...entry } = result

          await updateSnapshot(account.viewerId, entry, options.batchId, {
            recheck,
          })
          onResult(entry)

          if (detached) {
            return false
          }

          if (entry.outcome === UNFOLLOW_OUTCOMES.unconfirmed) {
            // Wait for an explicit resume before opening a new profile to verify the result.
            return pauseReason ?? UNFOLLOW_SIGNALS.network
          }

          if (entry.outcome === UNFOLLOW_RESULTS.limited) {
            if (
              !options.onLimited
              || (!options.hasMore && index === targets.length - 1)
            ) {
              return false
            }

            options.onLimited()

            if (!isPaused()) {
              return false
            }
          } else if (
            !preferences.continueOnFailure
            && entry.outcome === UNFOLLOW_RESULTS.failed
          ) {
            return false
          }

          break
        }

        if (signal.aborted) {
          return false
        }
      }

      return true
    },
  )
}

/**
 * Space native page readiness checks by 400 milliseconds.
 * @param remainingMs - Shorten the last poll to fit the deadline.
 * @returns A timer for the next poll.
 */
function waitForPoll(remainingMs = 400) {
  return new Promise(resolve => setTimeout(resolve, Math.min(400, remainingMs)))
}

/**
 * Check connectivity before reserving or dispatching a native action.
 * @returns Whether the browser explicitly reports it is offline.
 */
function isOffline() {
  return globalThis.navigator?.onLine === false
}

/**
 * Distinguish browser error documents from navigation by the user.
 * @param url - Current location of the temporary profile.
 * @returns Whether navigation ended on a browser network error page.
 */
function isNetworkErrorPage(url?: string) {
  return /^(?:about:neterror|chrome-error:\/\/)/.test(url ?? '')
}

/**
 * Bound a native command without retrying it if the response channel stalls.
 * @param tabId - Dedicated background profile.
 * @param request - Single-use command scoped to this document.
 * @param deadline - End of the applicable phase in epoch milliseconds.
 * @returns The original reply, null for a disconnected port, or a timeout signal.
 */
async function sendUnfollowCommand(
  tabId: number,
  request: v.InferOutput<typeof UnfollowRequestSchema>,
  deadline: number,
): Promise<unknown> {
  const timeout = createDeferred<typeof UNFOLLOW_SIGNALS.timeout>()
  const timer = setTimeout(
    () => timeout.resolve(UNFOLLOW_SIGNALS.timeout),
    Math.max(0, deadline - Date.now()),
  )

  try {
    return await Promise.race([
      browser.tabs.sendMessage(tabId, request).catch(() => null),
      timeout.promise,
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Open a fresh document and verify the live relationship before submitting.
 * @param account - Reviewed account.
 * @param target - One confirmed user.
 * @param signal - Cancellation before submission.
 * @param isPaused - Whether to discard this unsubmitted profile.
 * @param preferences - Profile and response deadlines.
 * @param onDetached - Stop the batch after recording any already submitted result.
 * @param batchId - Durable queue containing this target.
 * @param recheck - Replace an uncertain outcome only after fresh verification.
 * @param historyRetry - Verify a previous attempt in a new queue.
 * @returns An outcome after dispatch, a pause signal before dispatch, or a stop signal.
 */
async function runTarget(
  account: FollowingSnapshot,
  target: UnfollowTarget,
  signal: AbortSignal,
  isPaused: () => boolean,
  preferences: UnfollowPreferences,
  onDetached: () => void,
  batchId?: string,
  recheck = false,
  historyRetry = false,
): Promise<
  | (UnfollowOperation & { pauseReason?: UnfollowPauseReason })
  | UnfollowPauseReason
  | typeof UNFOLLOW_SIGNALS.viewerChanged
  | undefined
> {
  const { id, handle } = target
  const viewer = { viewerId: account.viewerId, handle: account.handle }
  const token = crypto.randomUUID()
  const request = v.parse(UnfollowRequestSchema, {
    viewer,
    id,
    handle,
    token,
    type: RELATIONSHIP_MESSAGES.unfollow,
    phase: UNFOLLOW_PHASES.prepare,
  })
  const url = `https://x.com/${handle}${UNFOLLOW_FRAGMENT}${token}`
  const entry: UnfollowOperation = {
    id,
    handle,
    token,
    at: Date.now(),
    outcome: UNFOLLOW_RESULTS.failed,
  }
  const eligible = async () =>
    canUnfollow(
      account,
      (await readSnapshots()).find(item => item.viewerId === account.viewerId),
      target,
      recheck || historyRetry,
    )

  if (!(await eligible())) {
    return {
      ...entry,
      outcome: UNFOLLOW_OUTCOMES.skipped,
    }
  }

  let detached = false
  const interrupted = () => detached || signal.aborted || isPaused()

  if (interrupted()) {
    return
  }

  if (isOffline()) {
    return UNFOLLOW_SIGNALS.network
  }

  let tabId: number | undefined
  const detach = () => {
    detached = true
    onDetached()
  }
  // Remember activation in the worker even if the document disappears before the next poll.
  const onActivated = (info: { tabId: number }) => {
    if (info.tabId === tabId) {
      detach()
    }
  }

  try {
    const tab = await browser.tabs
      .create({ url, active: false })
      .catch(() => undefined)
    const idOfTab = tab?.id

    if (!tab || idOfTab === undefined) {
      return UNFOLLOW_SIGNALS.network
    }

    tabId = idOfTab
    browser.tabs.onActivated.addListener(onActivated)

    if (tab.active) {
      detach()

      return
    }

    const deadline = Date.now() + preferences.loadSeconds * 1000
    let resultDeadline = 0

    while (Date.now() < deadline) {
      await waitForPoll(deadline - Date.now())

      if (interrupted()) {
        return
      }

      const current = await browser.tabs.get(tabId).catch(() => undefined)

      if (
        current
        && !current.active
        && (isOffline() || isNetworkErrorPage(current.url))
      ) {
        return UNFOLLOW_SIGNALS.network
      }

      if (
        !current
        || current.active
        || (current.pendingUrl && current.pendingUrl !== url)
        || (!current.pendingUrl
          && current.url
          && current.url !== url
          && current.status === 'complete')
      ) {
        detach()

        return
      }

      if (interrupted()) {
        return
      }

      const reply = await sendUnfollowCommand(idOfTab, request, deadline)

      if (reply === UNFOLLOW_SIGNALS.detached) {
        detach()

        return
      }

      if (reply === UNFOLLOW_SIGNALS.viewerChanged) {
        return reply
      }

      if (
        reply === UNFOLLOW_SIGNALS.network
        || reply === UNFOLLOW_SIGNALS.timeout
      ) {
        return reply
      }

      if (v.is(UnfollowRefusalSchema, reply)) {
        return {
          ...entry,
          outcome: reply,
        }
      }

      if (reply !== UNFOLLOW_SIGNALS.ready) {
        continue
      }

      const result = await navigator.locks.request(
        FOLLOWING_WRITE_LOCK,
        async () => {
          if (!(await eligible())) {
            return UNFOLLOW_OUTCOMES.skipped
          }

          if (interrupted()) {
            return
          }

          if (isOffline()) {
            return UNFOLLOW_SIGNALS.network
          }

          if (Date.now() >= deadline) {
            return UNFOLLOW_SIGNALS.timeout
          }

          // Persist before dispatch so worker termination cannot erase an in-flight write.
          entry.at = Date.now()
          entry.outcome = UNFOLLOW_OUTCOMES.unconfirmed
          await updateSnapshot(account.viewerId, entry, batchId, { recheck })

          // The user can activate or navigate the tab during the durable write.
          const latest = await browser.tabs.get(idOfTab).catch(() => undefined)
          const offline = isOffline() || isNetworkErrorPage(latest?.url)

          if (
            !latest
            || latest.active
            || (latest.pendingUrl && latest.pendingUrl !== url)
            || (!latest.pendingUrl
              && latest.url
              && latest.url !== url
              && !isNetworkErrorPage(latest.url))
          ) {
            detach()
          }

          const timedOut = Date.now() >= deadline
          const canSubmit =
            !interrupted() && !offline && !latest?.pendingUrl && !timedOut

          resultDeadline = Date.now() + preferences.resultSeconds * 1000
          const response = canSubmit
            ? await sendUnfollowCommand(
                idOfTab,
                { ...request, phase: UNFOLLOW_PHASES.commit },
                resultDeadline,
              )
            : undefined

          if (response === UNFOLLOW_SIGNALS.detached) {
            detach()
          }

          // Activation during dispatch cannot retract a click. Roll back only a
          // known non-submission and keep polling any potentially submitted action.
          if (
            !canSubmit
            || response === UNFOLLOW_SIGNALS.detached
            || response === UNFOLLOW_SIGNALS.viewerChanged
            || response === UNFOLLOW_SIGNALS.offlineBeforeSubmit
          ) {
            await updateSnapshot(
              account.viewerId,
              {
                ...entry,
                outcome: UNFOLLOW_OUTCOMES.skipped,
              },
              batchId,
              { recheck, rollback: true },
            )

            if (
              response === UNFOLLOW_SIGNALS.offlineBeforeSubmit
              || offline
              || latest?.pendingUrl
            ) {
              return UNFOLLOW_SIGNALS.network
            }

            if (timedOut) {
              return UNFOLLOW_SIGNALS.timeout
            }

            return response === UNFOLLOW_SIGNALS.viewerChanged
              ? response
              : undefined
          }

          if (v.is(UnfollowRefusalSchema, response)) {
            return response
          }

          return UNFOLLOW_OUTCOMES.unconfirmed
        },
      )

      if (!result || result === UNFOLLOW_SIGNALS.viewerChanged) {
        return result
      }

      if (
        result === UNFOLLOW_SIGNALS.network
        || result === UNFOLLOW_SIGNALS.timeout
      ) {
        return result
      }

      if (result !== UNFOLLOW_OUTCOMES.unconfirmed) {
        return {
          ...entry,
          outcome: result,
        }
      }

      while (Date.now() < resultDeadline) {
        await waitForPoll(resultDeadline - Date.now())
        const outcome = await sendUnfollowCommand(
          idOfTab,
          { ...request, phase: UNFOLLOW_PHASES.result },
          resultDeadline,
        )

        if (outcome === UNFOLLOW_SIGNALS.viewerChanged) {
          return outcome
        }

        if (v.is(UnfollowResultSchema, outcome)) {
          return {
            ...entry,
            outcome,
          }
        }

        if (outcome === UNFOLLOW_SIGNALS.timeout) {
          return {
            ...entry,
            pauseReason: UNFOLLOW_SIGNALS.timeout,
          }
        }

        if (outcome !== UNFOLLOW_SIGNALS.wait || isOffline()) {
          return {
            ...entry,
            pauseReason: UNFOLLOW_SIGNALS.network,
          }
        }
      }

      return {
        ...entry,
        pauseReason: UNFOLLOW_SIGNALS.timeout,
      }
    }

    return UNFOLLOW_SIGNALS.timeout
  } catch {
    // Preserve an uncertain result when the tab disappears after dispatch.
  } finally {
    if (tabId !== undefined) {
      try {
        if (!detached) {
          // Leave an unresponsive tab untouched after a one-second ownership check.
          const check = await sendUnfollowCommand(
            tabId,
            { ...request, phase: UNFOLLOW_PHASES.check },
            Date.now() + 1000,
          )
          const tab = await browser.tabs.get(tabId).catch(() => undefined)

          if (
            !tab
            || check === UNFOLLOW_SIGNALS.detached
            || tab.active
            || (tab.pendingUrl && tab.pendingUrl !== url)
            || (!tab.pendingUrl
              && tab.url
              && tab.url !== url
              && !isNetworkErrorPage(tab.url))
          ) {
            detach()
          } else if (!detached && !tab.pendingUrl && check === true) {
            // The user can close the profile after the final ownership check.
            await browser.tabs.remove(tabId).catch(detach)
          }
        }
      } finally {
        browser.tabs.onActivated.removeListener(onActivated)
      }
    }
  }

  return entry
}
