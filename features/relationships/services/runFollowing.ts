import { createDeferred, raceWithSignal } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { ViewerSchema } from '~/schemas/shared/viewer'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { SYNC_FRAGMENT } from '../constants/sync'
import {
  DEFAULT_SYNC_PREFERENCES,
  MAX_FOLLOWING_PAGES,
} from '../constants/syncPreferences'
import { SyncPreferencesSchema } from '../schemas/syncPreferences'
import {
  createFollowingScan,
  EvidenceSchema,
  TotalSchema,
} from '../utils/following'
import type { FollowingJob } from '../schemas/job'
import type { SyncPreferences } from '../schemas/syncPreferences'
import type { Continuation } from '../utils/continuation'
import type { FollowingPage } from '../utils/following'

/**
 * Reject malformed tab replies before using any handle for navigation.
 */
const ReplySchema = v.object({
  viewer: ViewerSchema,
  total: v.optional(TotalSchema),
  deferToSettings: v.optional(v.boolean()),
  pages: v.optional(
    v.pipe(v.array(EvidenceSchema), v.maxLength(MAX_FOLLOWING_PAGES)),
  ),
})

/**
 * Distinguish a missing X tab from validation errors followed by automatic cleanup.
 */
export class SyncTabClosedError extends Error {
  override name = 'SyncTabClosedError'
}

/**
 * A transient failure that leaves the last verified cursor safe to reuse.
 */
export class SyncInterruptedError extends Error {
  override name = 'SyncInterruptedError'

  /**
   * Localized by the popup and settings when the job pauses.
   */
  readonly reason: NonNullable<FollowingJob['pauseReason']>

  /**
   * @param reason - Reason to pause without discarding verified pages.
   * @param options - Underlying browser error, kept out of persisted progress.
   */
  constructor(
    reason: NonNullable<FollowingJob['pauseReason']>,
    options?: ErrorOptions,
  ) {
    super(`Following sync ${reason}`, options)
    this.reason = reason
  }
}

/**
 * Bound a tab reply even if the document stops responding mid-request.
 * @template T - Expected tab response.
 * @param reply - Pending response from the dedicated tab.
 * @param deadline - Absolute end of the current loading or pagination stage.
 * @param signal - Stop waiting immediately on a manual pause or cancellation.
 * @returns The tab response if it arrives before the deadline.
 */
async function waitForSyncReply<T>(
  reply: Promise<T>,
  deadline: number,
  signal?: AbortSignal,
) {
  const timeout = createDeferred<never>()
  const timer = setTimeout(
    () => timeout.reject(new SyncInterruptedError('timeout')),
    Math.max(0, deadline - Date.now()),
  )

  try {
    const result = Promise.race([reply, timeout.promise])

    return await (signal ? raceWithSignal(result, signal) : result)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Check the browser's live connectivity hint before navigating or scrolling.
 */
function checkSyncConnection() {
  if (globalThis.navigator?.onLine === false) {
    throw new SyncInterruptedError('network')
  }
}

/**
 * Verify the dedicated top-level document before reusing or closing a tab.
 * @param tabId - Tab from the current browser session.
 * @param path - Last requested sync path.
 * @returns False if ownership cannot be confirmed within one second.
 */
export async function isCurrentSyncTab(tabId: number, path: string) {
  return (
    (await waitForSyncReply(
      browser.tabs.sendMessage(
        tabId,
        {
          type: RELATIONSHIP_MESSAGES.checkFollowing,
          path,
        },
        { frameId: 0 },
      ),
      Date.now() + 1000,
    ).catch(() => false)) === true
  )
}

/**
 * Live sync tab and the next inactivity hint for the current stage.
 */
export interface SyncStage {
  /**
   * Tab created exclusively for this scan.
   */
  tabId: number
  /**
   * Identity confirmed in the sync document.
   */
  viewer?: v.InferOutput<typeof ViewerSchema>
  /**
   * Expected X pathname, checked again before a manual switch.
   */
  path: string
  /**
   * Epoch milliseconds at which to offer foreground recovery.
   */
  warnAt: number
}

/**
 * Durable recovery inputs stay in the worker and never travel with a tab message.
 */
interface RunFollowingOptions {
  /**
   * Pause or cancellation from the background manager.
   */
  signal: AbortSignal
  /**
   * Verified unique count and profile total.
   */
  onProgress: (count: number, total: number) => void
  /**
   * Policy validated once for the entire scan.
   * @default DEFAULT_SYNC_PREFERENCES
   */
  preferences?: SyncPreferences
  /**
   * Publish navigation and progress deadlines to subscribers.
   */
  onStage?: (stage: SyncStage) => void
  /**
   * Reuse only a tab verified in the same browser session.
   */
  recoveryTabId?: number
  /**
   * Original account, count and validated local responses.
   */
  checkpoint?: {
    job: FollowingJob
    pages: v.InferOutput<typeof EvidenceSchema>[]
  }
  /**
   * Commit each accepted group before publishing its count to observers.
   */
  save?: (count: number, total: number, pages: FollowingPage[]) => Promise<void>
}

/**
 * Drive a dedicated X tab through identity, profile and native list pagination.
 * @param options - Pacing, progress observers and optional recovery checkpoint.
 * @returns A complete snapshot ready for atomic replacement.
 */
export async function runFollowing(options: RunFollowingOptions) {
  const {
    signal,
    onProgress,
    onStage,
    preferences = DEFAULT_SYNC_PREFERENCES,
  } = options

  signal.throwIfAborted()
  checkSyncConnection()

  const {
    intervalMs,
    screens,
    adaptive,
    background,
    autoClose,
    loadSeconds,
    idleSeconds,
  } = v.parse(SyncPreferencesSchema, preferences)
  const { recoveryTabId, checkpoint } = options
  const scroll = { intervalMs, screens, adaptive, background }
  let path = '/home'
  const getUrl = () => `https://x.com${path}${SYNC_FRAGMENT}`
  const tab = await (
    recoveryTabId === undefined
      ? browser.tabs.create({ url: getUrl(), active: !background })
      : browser.tabs.update(recoveryTabId, { url: getUrl() })
  ).catch(error => {
    throw new SyncInterruptedError('network', { cause: error })
  })

  if (tab?.id === undefined) {
    throw new Error('Missing tab')
  }

  const id = tab.id
  let viewer: v.InferOutput<typeof ViewerSchema> | undefined
  let deadline = 0
  const resetDeadline = (seconds: number) => {
    const now = Date.now()

    deadline = now + seconds * 1000
    // Give users half the timeout to intervene, warning after at most ten seconds.
    onStage?.({
      tabId: id,
      viewer,
      path,
      warnAt: now + Math.min(10_000, seconds * 500),
    })
  }
  let memberCount = 0
  let shouldWait = false
  let hasPage = false
  let scan: ReturnType<typeof createFollowingScan> | undefined
  let total = 0
  let continuation: Continuation | undefined
  let needsFirstPage = false
  let savedCursor: string | undefined
  let savedComplete: FollowingPage['members'] | undefined

  try {
    resetDeadline(loadSeconds)

    while (Date.now() < deadline) {
      // Only one side of the channel waits between authorized reads.
      if (shouldWait) {
        await new Promise(resolve => setTimeout(resolve, intervalMs))
      }

      shouldWait = true
      signal.throwIfAborted()
      checkSyncConnection()

      const current = await browser.tabs.get(id).catch(() => {
        throw new SyncTabClosedError()
      })

      signal.throwIfAborted()

      if (Date.now() >= deadline) {
        break
      }

      if (
        current.url
        && current.url !== getUrl()
        && current.status === 'complete'
      ) {
        if (/^(?:about:neterror|chrome-error:\/\/)/.test(current.url)) {
          throw new SyncInterruptedError('network')
        }

        throw new Error('Left sync tab')
      }

      const reply = await waitForSyncReply(
        browser.tabs
          .sendMessage(id, {
            type: RELATIONSHIP_MESSAGES.readFollowing,
            path,
            scroll,
            ...(continuation ? { continuation } : {}),
          })
          .catch(() => null),
        deadline,
        signal,
      )

      signal.throwIfAborted()

      if (Date.now() >= deadline) {
        break
      }

      if (!reply) {
        continue
      }

      const data = v.parse(ReplySchema, reply)

      continuation = undefined
      const owner = checkpoint?.job.viewer

      if (
        owner
        && (owner.viewerId !== data.viewer.viewerId
          || owner.handle !== data.viewer.handle)
      ) {
        throw new Error('Sync account changed')
      }

      if (
        viewer
        && (viewer.viewerId !== data.viewer.viewerId
          || viewer.handle !== data.viewer.handle)
      ) {
        throw new Error('Viewer changed')
      }

      if (!viewer) {
        viewer = data.viewer
        path = `/${viewer.handle}`
      } else if (scan === undefined) {
        if (data.total === undefined) {
          continue
        }

        total = data.total

        if (
          checkpoint
          && ((checkpoint.job.count > 0 && !checkpoint.pages.length)
            || (checkpoint.pages.length && !total))
        ) {
          throw new Error('Incomplete checkpoint')
        }

        // A manual pause can occur after identifying the viewer but before reading the total.
        if (
          checkpoint?.job.viewer
          && (checkpoint.job.total || checkpoint.pages.length)
          && checkpoint.job.total !== total
        ) {
          throw new Error('Following count changed')
        }

        if (!checkpoint?.pages.length) {
          await options.save?.(0, total, [])
          onProgress(0, total)
        }

        if (!total) {
          return {
            ...viewer,
            members: [],
            at: Date.now(),
          }
        }

        scan = createFollowingScan(viewer.viewerId, total)

        if (checkpoint?.pages.length) {
          // Revalidate saved pages through exactly the same cursor and duplicate checks.
          for (const page of checkpoint.pages) {
            const result = scan(page)

            memberCount = result.count
            savedComplete = result.complete

            if (page.kind === 'page') {
              savedCursor = page.next
            }
          }

          if (!checkpoint.job.viewer || memberCount !== checkpoint.job.count) {
            throw new Error('Invalid saved count')
          }

          needsFirstPage = true
        }

        path += '/following'
      } else {
        if (!data.pages) {
          continue
        }

        shouldWait =
          data.deferToSettings === true && (!adaptive || !data.pages.length)
        let complete: ReturnType<typeof scan>['complete']

        const accepted: FollowingPage[] = []
        let interrupted = false

        for (const page of data.pages) {
          if (page.kind === 'network') {
            // A single reply can contain valid pages followed by a failed request.
            interrupted = true
            break
          }

          if (needsFirstPage) {
            const first = checkpoint?.pages[0]

            if (
              page.kind !== 'page'
              || page.cursor !== undefined
              || page.id !== viewer.viewerId
              || first?.kind !== 'page'
              || page.members.length !== first.members.length
              || page.members.some(
                (member, index) =>
                  member.id !== first.members[index]?.id
                  || member.handle !== first.members[index]?.handle
                  || member.status !== first.members[index]?.status,
              )
            ) {
              throw new Error('Following list changed')
            }

            needsFirstPage = false
            resetDeadline(idleSeconds)

            if (savedComplete) {
              complete = savedComplete
            } else {
              if (page.end || !page.next || !savedCursor) {
                throw new Error('Missing continuation')
              }

              if (page.next !== savedCursor) {
                continuation = { viewer, from: page.next, next: savedCursor }
              }
            }

            continue
          }

          continuation = undefined
          // Validate every continuation, including any trailing page after a terminal one.
          const result = scan(page)

          if (page.kind === 'page') {
            accepted.push(page)
          }

          if (!hasPage || result.count > memberCount) {
            resetDeadline(idleSeconds)
            hasPage = true
          }

          memberCount = result.count
          complete = result.complete
        }

        if (accepted.length) {
          await options.save?.(memberCount, total, accepted)
          onProgress(memberCount, total)
        }

        if (complete) {
          return {
            ...viewer,
            members: complete,
            at: Date.now(),
          }
        }

        if (interrupted) {
          throw new SyncInterruptedError('network')
        }

        continue
      }

      signal.throwIfAborted()

      try {
        await browser.tabs.update(id, { url: getUrl() })
      } catch (error) {
        throw new SyncInterruptedError('network', { cause: error })
      }

      resetDeadline(loadSeconds)
      shouldWait = false
    }

    throw new SyncInterruptedError('timeout')
  } finally {
    if (autoClose && (await isCurrentSyncTab(id, path))) {
      await browser.tabs.remove(id).catch(() => {})
    }
  }
}
