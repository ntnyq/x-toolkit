import * as v from 'valibot'
import { browser } from '#imports'
import {
  closeCircleTab,
  collectCircle,
  retryCircleTabCleanup,
} from '~/features/interaction-circle/utils/manager'
import {
  clearCircleAccount,
  deferCircleTabCleanup,
  readCircle,
  readCircleAccounts,
  recoverCircleRuns,
  removeAvatarTab,
  saveCircle,
} from '~/features/interaction-circle/utils/repository'
import { CircleCommandSchema } from '~/schemas/interaction-circle/messages'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import { logger } from '~/utils/logger'
import { sha256Hex } from '~/utils/sha256Hex'
import { readTabs } from './historyTabs'
import type { CircleSourceRun } from '~/features/interaction-circle/utils/repository'
import type { Sender } from './historyTabs'

/**
 * Total time in milliseconds allowed for tab cleanup before serving commands.
 */
const CIRCLE_STARTUP_CLEANUP_TIMEOUT_MS = 2000
/**
 * Limit simultaneous tab lookups and ownership checks during startup.
 */
const CIRCLE_STARTUP_CLEANUP_CONCURRENCY = 3
/**
 * Session storage key for the first skipped checkpoint when retry writes fail.
 */
const CIRCLE_CLEANUP_TAB_KEY = 'circleCleanupNextTab'
/**
 * Keep a stalled session read from consuming the startup cleanup budget.
 */
const CIRCLE_SESSION_READ_TIMEOUT_MS = 100

/**
 * Pending portrait or timeline checkpoint with an assigned browser tab.
 */
type CleanupTab = Awaited<ReturnType<typeof recoverCircleRuns>>[number] & {
  /**
   * Browser ID used to narrow the lookup before comparing checkpoint keys.
   */
  tabId: number
}

/**
 * Mirror the IndexedDB primary keys without persisting account IDs or URLs in session storage.
 * @param run - Checkpoint whose retry count and position may change between starts.
 * @returns A queue position identifier used only for scheduling.
 */
async function getCleanupTabKey(run: CleanupTab) {
  const key =
    'avatarOwnerId' in run
      ? ['avatarTabs', run.avatarOwnerId, run.tabId, run.url]
      : ['runs', run.ownerId, run.runId, run.source]

  return `${run.tabId}:${await sha256Hex(JSON.stringify(key))}`
}

/**
 * @param runs - Current queue after expiry and retry ordering.
 * @param key - First skipped checkpoint from the previous startup.
 * @returns Its current index, or zero when the checkpoint is gone.
 */
async function findCleanupOffset(runs: CleanupTab[], key: string | undefined) {
  if (key) {
    for (const [index, run] of runs.entries()) {
      if (
        key.startsWith(`${run.tabId}:`)
        && (await getCleanupTabKey(run)) === key
      ) {
        return index
      }
    }
  }

  return 0
}

/**
 * @returns The first skipped checkpoint key, or undefined for normal retry ordering.
 */
async function readNextCleanupTabKey() {
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    const values = await Promise.race([
      browser.storage.session.get(CIRCLE_CLEANUP_TAB_KEY),
      new Promise<undefined>(resolve => {
        timer = setTimeout(
          () => resolve(undefined),
          CIRCLE_SESSION_READ_TIMEOUT_MS,
        )
      }),
    ])
    const key = values?.[CIRCLE_CLEANUP_TAB_KEY]

    return typeof key === 'string' ? key : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Preserve unfinished checkpoints for the next startup when tab lookups stall.
 */
async function recoverCircleTabs() {
  const runs = (await recoverCircleRuns()).filter(
    (run): run is CleanupTab => run.tabId !== undefined,
  )
  let processed = 0
  let hasCleanupFailure = false
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(
    () => controller.abort(),
    CIRCLE_STARTUP_CLEANUP_TIMEOUT_MS,
  )
  // Completed tabs disappear and successful retry writes can reorder the queue.
  const nextTabKey =
    runs.length > CIRCLE_STARTUP_CLEANUP_CONCURRENCY
      ? await readNextCleanupTabKey()
      : undefined
  const offset = await findCleanupOffset(runs, nextTabKey).catch(() => {
    logger.warn('Circle cleanup position could not be resolved')

    return 0
  })

  // Each worker takes the next checkpoint only after its previous write finishes.
  async function cleanPendingTabs() {
    while (!signal.aborted && processed < runs.length) {
      const run = runs[(offset + processed) % runs.length]!

      processed++

      try {
        if (!(await closeCircleTab(run.tabId, run.url, signal))) {
          await deferCircleTabCleanup(run)
        } else if ('avatarOwnerId' in run) {
          await removeAvatarTab(run.avatarOwnerId, run.tabId, run.url)
        } else {
          await saveCircle({
            ...run,
            cleanupPending: false,
            cleanupAttempts: undefined,
          })
        }
      } catch {
        // Leave the checkpoint for the next startup and continue with other tabs.
        hasCleanupFailure = true
      }
    }
  }

  try {
    // Wait for all writes even on failure so a later clear cannot be undone.
    const results = await Promise.allSettled(
      Array.from(
        { length: CIRCLE_STARTUP_CLEANUP_CONCURRENCY },
        cleanPendingTabs,
      ),
    )

    if (
      hasCleanupFailure
      || results.some(result => result.status === 'rejected')
    ) {
      logger.warn('Circle tab cleanup failed')
    }

    // Only rotate when failed writes left the normal retry ordering incomplete.
    const next =
      hasCleanupFailure && processed < runs.length
        ? runs[(offset + processed) % runs.length]
        : undefined
    const key = next && (await getCleanupTabKey(next))

    if (key) {
      browser.storage.session
        .set({ [CIRCLE_CLEANUP_TAB_KEY]: key })
        .catch(() => {
          logger.warn('Circle cleanup position could not be saved')
        })
    } else if (nextTabKey !== undefined) {
      browser.storage.session.remove(CIRCLE_CLEANUP_TAB_KEY).catch(() => {
        logger.warn('Circle cleanup position could not be cleared')
      })
    }
  } finally {
    clearTimeout(timer)
  }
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
  const failedOwners = new Set<string>()
  let generation = 0
  let isClearing = false
  const ready =
    typeof indexedDB === 'undefined'
      ? Promise.resolve()
      : recoverCircleTabs().catch(() => {
          logger.warn('Circle recovery failed')
        })

  return async (message: unknown, sender: Sender) => {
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

    await ready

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

        if (command.type === CIRCLE_MESSAGES.progress) {
          return {
            ok: true,
          }
        }

        const version = generation
        const result = await readCircle(command)

        if (version === generation) {
          return {
            ok: true,
            ...result,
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

      try {
        if (active?.ownerId === command.ownerId) {
          active.controller.abort()
          await active.done
        }

        // A failed verification must not prevent the requested deletion.
        await retryCircleTabCleanup(command.ownerId).catch(() => {
          logger.warn('Circle tab cleanup before clearing failed')
        })
        await clearCircleAccount(command.ownerId)
        failedOwners.delete(command.ownerId)
        generation++

        return {
          ok: true,
        }
      } finally {
        isClearing = false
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
    failedOwners.delete(command.viewer.viewerId)
    const done = collectCircle(
      runId,
      command.viewer,
      command.range,
      controller.signal,
      progress,
    )
      .catch(() => {
        failedOwners.add(command.viewer.viewerId)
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
}
