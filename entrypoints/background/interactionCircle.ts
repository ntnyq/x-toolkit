import { raceWithSignal } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { getCircleDatabaseRevision } from '~/features/interaction-circle/utils/database'
import {
  collectCircle,
  createCircleTabOwnership,
  retryCircleTabCleanup,
  retryCircleTabClose,
  withCircleActivations,
} from '~/features/interaction-circle/utils/manager'
import { createCircleQueryScheduler } from '~/features/interaction-circle/utils/queryScheduler'
import {
  clearCircleAccount,
  isCircleAccountEmpty,
  readCircleAccounts,
} from '~/features/interaction-circle/utils/repository'
import {
  protectCircleTabRelease,
  retireCircleTabRelease,
} from '~/features/interaction-circle/utils/tabRelease'
import { withCircleDeadline } from '~/features/interaction-circle/utils/transactions'
import { CircleCommandSchema } from '~/schemas/interaction-circle/messages'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import { logger } from '~/utils/logger'
import { recoverCircleTabs } from './circleRecovery'
import { readTabs } from './historyTabs'
import type { CircleSourceRun } from '~/features/interaction-circle/utils/repository'
import type { Sender } from './historyTabs'

/**
 * Allow a large account deletion fifteen seconds before releasing the command lock.
 */
const CIRCLE_CLEAR_TIMEOUT_MS = 15000
/**
 * Allow a committed transaction to deliver its completion notification.
 */
const CIRCLE_COMMIT_GRACE_MS = 2000
/**
 * Last wait for the original transaction after releasing the command lock.
 */
const CIRCLE_LATE_COMMIT_MS = 10000

/**
 * Let commands proceed between bounded retries of interrupted status writes.
 */
const CIRCLE_RECOVERY_RETRY_MS = 5000
/**
 * Avoid repeatedly opening transactions when a long-lived background has
 * no incoming commands. Suspended workers resume from the stored cursor.
 */
const CIRCLE_IDLE_RETRY_MS = 60_000

/**
 * One validated page request, from admission through ranking delivery.
 */
interface CircleSubscription {
  /**
   * Browser tab ID, or the request ID for a popup without a tab.
   */
  page: string
  /**
   * Distinguishes older requests from their replacements on the same page.
   */
  requestId?: string
  /**
   * Stops waits that precede registration in the ranking scheduler.
   */
  controller: AbortController
}

/**
 * Keep one writer per extension, including across asynchronous clear requests.
 * @returns Extension-page command handler with startup recovery.
 */
export function createCircleManager() {
  let active:
    | {
        ownerId: string
        runId: string
        progress: CircleSourceRun[]
        controller: AbortController
        done: Promise<void>
      }
    | undefined
  // A delayed clear can retire only the failure it observed for this owner.
  const failedOwners = new Map<string, string>()
  let generation = 0
  // Both counters are monotonic. A close invalidates cached windows and
  // outstanding reads even before the replacement connection is opened.
  const getGeneration = () => generation + getCircleDatabaseRevision()
  const rankings = createCircleQueryScheduler(undefined, getGeneration)
  let isClearing = false
  // Keep a single recovery barrier. A failed connection must not allow
  // an unrelated query to reopen the database without restoring checkpoints.
  const ownership = createCircleTabOwnership()
  let startup: ReturnType<typeof ownership.watch> | undefined
  let ready: Promise<boolean> | undefined
  let retryAt = Infinity
  let idleRetry: ReturnType<typeof setTimeout> | undefined

  function resumeWhenIdle() {
    if (active || isClearing) {
      idleRetry = setTimeout(resumeWhenIdle, CIRCLE_IDLE_RETRY_MS)

      return
    }

    ready = connect()
  }

  async function connect() {
    if (typeof indexedDB === 'undefined') {
      return true
    }

    clearTimeout(idleRetry)
    idleRetry = undefined
    retryAt = Infinity
    // A failed snapshot keeps its original listener until a complete read.
    startup ??= ownership.watch()
    const result = await recoverCircleTabs(ownership)

    if (result === 'ready' || result === 'deferred') {
      startup.stop()
      startup = undefined

      if (result === 'deferred') {
        retryAt = performance.now() + CIRCLE_RECOVERY_RETRY_MS
      }
    } else {
      // A validated command may retry a missing snapshot immediately.
      ready = undefined
    }

    // First failures and subsequent retries share one bounded idle timer.
    // connect() cancels it when an incoming command starts recovery first.
    if (result !== 'ready') {
      idleRetry = setTimeout(resumeWhenIdle, CIRCLE_IDLE_RETRY_MS)
    }

    return result !== 'failed'
  }

  ready = connect()

  // Include queries queued before scheduler registration. Only the exact
  // request can cancel a subscriber unless its browser tab was removed.
  const queries = new Set<CircleSubscription>()

  function cancelQueries(page: string, requestId?: string) {
    for (const query of queries) {
      if (
        query.page === page
        && (requestId === undefined || requestId === query.requestId)
      ) {
        query.controller.abort()
      }
    }

    rankings.cancel(page, requestId)
  }

  // Keep commit effects attached to the actual transaction even when the
  // command times out. Never delete a newer scan's failure indication.
  async function clearOwner(ownerId: string) {
    if (active?.ownerId === ownerId) {
      active.controller.abort()
      await active.done
    }

    let missed = false

    await retryCircleTabCleanup(ownerId, ownership).catch(() => {
      missed = true
      logger.warn('Circle tab cleanup before clearing failed')
    })
    const failedRun = failedOwners.get(ownerId)
    let pendingCommit:
      | Awaited<ReturnType<typeof clearCircleAccount>>
      | undefined
    let confirmedCommit = false
    let completion: Promise<void> | undefined
    let cleanup: Promise<unknown> | undefined

    // Start the missed pre-clear check while activation history is continuous,
    // even when the irreversible transaction has not delivered its event yet.
    function verifyTabs(
      documents: Awaited<ReturnType<typeof clearCircleAccount>>,
    ) {
      cleanup ??= Promise.allSettled(
        documents.map(async ({ tabId, url, released }) => {
          if (!missed || tabId === undefined || released) {
            return
          }

          // A failed transaction may still leave the checkpoint recoverable.
          if (
            (await retryCircleTabClose(tabId, url, ownership))
            && !confirmedCommit
          ) {
            protectCircleTabRelease(tabId, url)
          }
        }),
      )

      return cleanup
    }

    function onCommit(cleared: Awaited<ReturnType<typeof clearCircleAccount>>) {
      if (confirmedCommit) {
        return
      }

      confirmedCommit = true

      if (failedRun === failedOwners.get(ownerId)) {
        failedOwners.delete(ownerId)
      }

      generation++
      rankings.clearSnapshot()
      cleanup = verifyTabs(cleared).then(() => {
        for (const { tabId, url } of cleared) {
          if (tabId !== undefined) {
            ownership.retire(tabId, url)
            retireCircleTabRelease(tabId, url)
          }
        }
      })
    }

    try {
      await withCircleDeadline(CIRCLE_CLEAR_TIMEOUT_MS, signal => {
        completion = clearCircleAccount(ownerId, signal, documents => {
          pendingCommit = documents
        }).then(onCommit)

        return completion
      })
    } catch (error) {
      if (!pendingCommit || !completion) {
        ownership.preserve()

        throw error
      }

      const committed = completion
      const documents = pendingCommit

      verifyTabs(documents)

      // The notification may be delayed indefinitely. Confirm the deletion
      // without issuing a second write or invalidating a subsequent scan.
      const confirmed = await withCircleDeadline(
        CIRCLE_COMMIT_GRACE_MS,
        signal =>
          Promise.race([
            committed.then(() => true),
            isCircleAccountEmpty(ownerId, signal)
              .catch(() => false)
              .then(empty => empty || committed.then(() => true)),
          ]),
      ).catch(() => false)

      if (confirmed) {
        onCommit(documents)
      } else {
        // No more writes can be issued by this transaction. Drop any stale
        // snapshot before other commands resume, then await only its own event.
        generation++
        rankings.clearSnapshot()

        await cleanup

        return {
          committed,
        }
      }
    }

    await cleanup
  }

  async function handle(message: unknown, sender: Sender) {
    if (
      sender.id !== browser.runtime.id
      || (sender.frameId !== 0 && (sender.tab || sender.frameId !== undefined))
      || sender.tab?.incognito
      || browser.extension?.inIncognitoContext
      || !(
        ['/popup.html', '/options.html', '/interaction-circle.html'] as const
      ).some(path => sender.url?.split('#')[0] === browser.runtime.getURL(path))
    ) {
      return {
        ok: false,
        error: 'invalidSender',
      }
    }

    const parsed = v.safeParse(CircleCommandSchema, message)

    if (!parsed.success) {
      return {
        ok: false,
        error: 'invalidMessage',
      }
    }

    const command = parsed.output

    const getSubscriber = (id: string) =>
      sender.tab?.id === undefined ? id : String(sender.tab.id)

    if (command.type === CIRCLE_MESSAGES.cancelQuery) {
      cancelQueries(getSubscriber(command.requestId), command.requestId)

      return {
        ok: true,
      }
    }

    if (command.type !== CIRCLE_MESSAGES.query) {
      return execute(command)
    }

    const query = {
      page: getSubscriber(command.requestId ?? crypto.randomUUID()),
      requestId: command.requestId,
      controller: new AbortController(),
    }

    queries.add(query)

    try {
      return await execute(command, query)
    } finally {
      queries.delete(query)
    }
  }

  async function execute(
    command: Exclude<
      v.InferOutput<typeof CircleCommandSchema>,
      { type: typeof CIRCLE_MESSAGES.cancelQuery }
    >,
    query?: CircleSubscription,
  ) {
    // Retry deferred status work on the next idle command. Concurrent
    // callers join the same recovery and no new snapshot may race a writer.
    const signal = query?.controller.signal

    if (!active && !isClearing) {
      if (performance.now() >= retryAt) {
        resumeWhenIdle()
      }

      const barrier = (ready ??= connect())
      const connected = signal
        ? await raceWithSignal(barrier, signal).catch(() => false)
        : await barrier

      if (signal?.aborted) {
        return {
          ok: false,
          error: 'superseded',
        }
      }

      if (!connected) {
        return {
          ok: false,
          error: 'storage',
        }
      }
    }

    if (command.type === CIRCLE_MESSAGES.accounts) {
      const [accounts, tabs] = await Promise.all([
        readCircleAccounts(),
        readTabs(),
      ])

      for (const tab of tabs) {
        accounts.set(tab.viewerId, tab.handle)
      }

      return {
        ok: true,
        accounts: Array.from(accounts, ([viewerId, handle]) => ({
          viewerId,
          handle,
          connected: tabs.some(tab => tab.viewerId === viewerId),
        })),
      }
    }

    if (
      command.type === CIRCLE_MESSAGES.query
      || command.type === CIRCLE_MESSAGES.progress
    ) {
      // Retry a snapshot if a scan or clear started while storage was pending.
      for (;;) {
        if (active?.ownerId === command.ownerId) {
          return {
            ok: true,
            activeRunId: active.runId,
            runs: structuredClone(active.progress),
          }
        }

        if (command.type === CIRCLE_MESSAGES.progress || !query) {
          return {
            ok: true,
          }
        }

        const version = getGeneration()
        const result = await rankings.request(
          command,
          query.page,
          version,
          command.requestId,
        )

        if (!result || signal?.aborted) {
          return {
            ok: false,
            error: 'superseded',
          }
        }

        if (version === getGeneration()) {
          return {
            ok: true,
            ...result,
            // Active scans return above. An interrupted recovery or failed final
            // write can leave a running checkpoint in an otherwise idle account.
            runs: result.runs.map(run =>
              run.status === 'running'
                ? { ...run, status: 'interrupted' as const }
                : run,
            ),
            hasFailed: failedOwners.has(command.ownerId),
          }
        }
      }
    }

    if (command.type === CIRCLE_MESSAGES.cancel) {
      if (active?.runId !== command.runId) {
        return {
          ok: false,
          error: 'missing',
        }
      }

      active.controller.abort()
      await active.done

      return {
        ok: true,
      }
    }

    if (isClearing) {
      return {
        ok: false,
        error: 'busy',
      }
    }

    if (command.type === CIRCLE_MESSAGES.clear) {
      isClearing = true

      let pending

      try {
        pending = await withCircleActivations(
          () => clearOwner(command.ownerId),
          ownership,
        )
      } finally {
        isClearing = false
      }

      if (pending) {
        const { committed } = pending

        await withCircleDeadline(CIRCLE_LATE_COMMIT_MS, () => committed)
      }

      return {
        ok: true,
      }
    }

    if (active) {
      return {
        ok: false,
        error: 'busy',
      }
    }

    const runId = crypto.randomUUID()
    const controller = new AbortController()
    const progress: CircleSourceRun[] = []

    generation++
    rankings.clearSnapshot()
    failedOwners.delete(command.viewer.viewerId)
    const done = collectCircle(
      runId,
      command.viewer,
      command.range,
      controller.signal,
      progress,
      rankings,
      ownership,
    )
      .catch(() => {
        failedOwners.set(command.viewer.viewerId, runId)
        logger.warn('Circle checkpoint or profile collection failed')
      })
      .finally(() => {
        active = undefined
      })

    active = {
      ownerId: command.viewer.viewerId,
      runId,
      controller,
      done,
      progress,
    }

    return {
      ok: true,
      runId,
    }
  }

  return Object.assign(handle, {
    releaseTab(tabId: number) {
      ownership.forget(tabId)
      cancelQueries(String(tabId))
    },
  })
}
