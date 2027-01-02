import { createDeferred, raceWithSignal } from '@ntnyq/utils'
import * as v from 'valibot'
import { browser } from '#imports'
import { CircleCaptureSignalSchema } from '~/schemas/interaction-circle/messages'
import { CIRCLE_MESSAGES } from '~/schemas/interaction-circle/messageTypes'
import {
  CIRCLE_SOURCES,
  MAX_CIRCLE_CLOCK_SKEW_MS,
} from '~/schemas/interaction-circle/model'
import { logger } from '~/utils/logger'
import { createCircleQueryScheduler } from './queryScheduler'
import {
  readAvatarTabs,
  removeAvatarTab,
  saveAvatarTab,
  saveCircle,
  saveCircleAvatar,
} from './repository'
import { getCircleUrl } from './route'
import {
  CIRCLE_CLEANUP_TIMEOUT_MS,
  CIRCLE_OPERATION_TIMEOUT_MS,
  CIRCLE_POLL_INTERVAL_MS,
  createCircleTabSession,
  readCircleTab,
  releaseCircleTab,
  releaseCreatedTab,
} from './tabLifecycle'
import {
  circleWorkerId,
  createCircleTabOwnership,
  withCircleActivations,
} from './tabOwnership'
import { protectCircleTabRelease } from './tabRelease'
import { withCircleDeadline } from './transactions'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'
import type { Viewer } from '~/schemas/shared/viewer'
import type { CircleDocumentBinding, CircleTabOwnership } from '../types'
import type { CircleSourceRun } from './repository'

/**
 * Maximum sequential profile visits after a single timeline scan.
 */
const MAX_CIRCLE_PROFILE_VISITS = 5
/**
 * Bound each source to about five minutes of polling.
 */
const MAX_CIRCLE_POLL_ATTEMPTS = 460
/**
 * Stop after about twenty seconds without a valid response.
 */
const MAX_CIRCLE_SILENT_POLLS = 30
/**
 * Retry scrolling every sixth unanswered poll.
 */
const CIRCLE_SCROLL_RETRY_INTERVAL = 6

/**
 * Stop waiting for the top frame on timeout or cancellation. Late replies are ignored.
 * @param reply - Pending message to the temporary document.
 * @param timeoutMs - Remaining time for this poll in milliseconds.
 * @param signal - Cancellation for the current scan.
 * @returns The response, or undefined if the document has no receiver.
 * @throws When the deadline expires or the caller cancels the scan.
 */
async function waitForCircleReply(
  reply: Promise<unknown>,
  timeoutMs: number,
  signal: AbortSignal,
) {
  const timeout = createDeferred<never>()
  const timer = setTimeout(
    () => timeout.reject(new Error('Circle reply timed out')),
    timeoutMs,
  )

  try {
    const result = Promise.race([reply.catch(() => undefined), timeout.promise])

    return await raceWithSignal(result, signal)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Track new action IDs separately from interaction counts and cursor movement.
 * @param run - Mutable source checkpoint for this tab.
 * @returns Page reducer scoped to this scan.
 */
export function createCircleProgressTracker(run: CircleSourceRun) {
  const seen = new Set<string>()
  let idlePageCount = 0
  let consecutiveOlderPageCount = 0

  return (page: CircleCapturePage) => {
    run.pages++
    run.excluded += page.excluded
    const times: number[] = []

    for (const { id, time } of page.posts) {
      if (seen.has(id)) {
        continue
      }

      seen.add(id)
      times.push(time)
      run.earliestMs = Math.min(run.earliestMs ?? time, time)
      run.latestMs = Math.max(run.latestMs ?? time, time)
    }

    run.posts = seen.size
    idlePageCount = times.length || page.advanced ? 0 : idlePageCount + 1
    consecutiveOlderPageCount =
      times.length && Math.max(...times) < run.range.startMs
        ? consecutiveOlderPageCount + 1
        : 0

    if (page.terminal) {
      run.status = 'end'
    } else if (consecutiveOlderPageCount >= 2) {
      run.status = 'boundary'
    } else if (idlePageCount >= 2) {
      run.status = 'idle'
    }
  }
}

/**
 * Poll the top frame, rechecking navigation and account before every write.
 * @param run - Timeline checkpoint or a single missing portrait lookup.
 * @param viewer - Expected account and handle.
 * @param url - Exact temporary tab URL.
 * @param signal - Cancellation shared by all sources.
 * @param binding - The original document of this visit.
 * @returns Reason for leaving the source.
 */
async function scanCircleSource(
  run: CircleSourceRun | { tabId: number; peerId: string; handle: string },
  viewer: Viewer,
  url: string,
  signal: AbortSignal,
  binding: CircleDocumentBinding,
): Promise<CircleSourceRun['status']> {
  const tabId = run.tabId

  if (tabId === undefined) {
    return 'error'
  }

  const controller = new AbortController()
  const cancel = () => controller.abort()

  if (signal.aborted) {
    return 'cancelled'
  }

  if (binding.navigation.aborted) {
    return 'detached'
  }

  binding.navigation.addEventListener('abort', cancel, { once: true })
  signal.addEventListener('abort', cancel, { once: true })

  try {
    const status = await pollCircleDocument(
      run,
      viewer,
      url,
      controller.signal,

      binding,
      tabId,
    )

    return binding.navigation.aborted ? 'detached' : status
  } catch (error) {
    if (!controller.signal.aborted) {
      throw error
    }

    return binding.navigation.aborted ? 'detached' : 'cancelled'
  } finally {
    binding.navigation.removeEventListener('abort', cancel)
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * @param run - Source or portrait progress.
 * @param viewer - Selected account.
 * @param url - Exact marked route.
 * @param signal - Ends on cancellation, activation or navigation.
 * @param binding - Fixed document identity for every authorization attempt.
 * @param tabId - Target of the bounded top-frame requests.
 * @returns Terminal source status.
 */
async function pollCircleDocument(
  run: CircleSourceRun | { tabId: number; peerId: string; handle: string },
  viewer: Viewer,
  url: string,
  signal: AbortSignal,
  binding: CircleDocumentBinding,
  tabId: number,
): Promise<CircleSourceRun['status']> {
  const marker = new URL(url).hash
  // Keep speculative counters private until the page transaction commits.
  const draft = 'source' in run ? { ...run } : undefined
  const accept = draft ? createCircleProgressTracker(draft) : undefined
  let unresponsivePollCount = 0
  let canClaim = true
  const silenceMs = (MAX_CIRCLE_SILENT_POLLS + 1) * CIRCLE_POLL_INTERVAL_MS
  let silenceDeadline = Date.now() + silenceMs
  const lookup = () =>
    withCircleDeadline(
      Math.max(0, silenceDeadline - Date.now()),
      deadline => readCircleTab(tabId, url, deadline, binding),
      signal,
    ).catch(() =>
      signal.aborted ? ('cancelled' as const) : ('timeout' as const),
    )
  // Start discovery before the first polling interval, including for quick stops.
  let documentId = await withCircleDeadline(
    CIRCLE_CLEANUP_TIMEOUT_MS,
    binding,
    signal,
  ).catch(() => undefined)

  // Limit unresponsive pages to about 20 seconds and busy sources to about five minutes.
  for (let tick = 0; tick < MAX_CIRCLE_POLL_ATTEMPTS; tick++) {
    await new Promise(resolve => setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS))

    if (signal.aborted) {
      return 'cancelled'
    }

    const tab = await lookup()

    if (typeof tab === 'string') {
      return tab
    }

    // Slow replies and the delays between polls share a single silence deadline.
    const remainingMs = silenceDeadline - Date.now()

    if (++unresponsivePollCount > MAX_CIRCLE_SILENT_POLLS || remainingMs <= 0) {
      return 'timeout'
    }

    if (tab.url === 'about:blank') {
      continue
    }

    if (tab.url && tab.url !== url) {
      return 'detached'
    }

    if (signal.aborted) {
      return 'cancelled'
    }

    let response: unknown

    try {
      documentId ??= await withCircleDeadline(remainingMs, binding, signal)

      if (documentId === false) {
        return 'detached'
      }

      if (!documentId) {
        continue
      }

      signal.throwIfAborted()
      // A navigation while the request is outstanding invalidates its reply.
      binding.claim()
      response = await waitForCircleReply(
        browser.tabs.sendMessage(
          tabId,
          {
            type: CIRCLE_MESSAGES.poll,
            marker,
            url,
            ownerId: viewer.viewerId,
            claim: canClaim,
            workerId: circleWorkerId,
            documentId,
            scroll: 'source' in run && run.pages > 0,
            // Periodically back up to retrigger the page's load sentinel.
            retry: unresponsivePollCount % CIRCLE_SCROLL_RETRY_INTERVAL === 0,
          },
          { frameId: 0 },
        ),
        Math.max(0, silenceDeadline - Date.now()),
        signal,
      )
    } catch {
      return signal.aborted ? 'cancelled' : 'timeout'
    }

    if (signal.aborted) {
      return 'cancelled'
    }

    if (!response) {
      continue
    }

    // Never authorize a replacement document after the first live response.
    canClaim = false
    const parsed = v.safeParse(CircleCaptureSignalSchema, response)

    if (!parsed.success || parsed.output.marker !== marker) {
      return 'invalid'
    }

    const { error, page, profile, viewer: identity } = parsed.output

    if (error) {
      return error
    }

    if (!page && !profile) {
      continue
    }

    if (
      identity?.viewerId !== viewer.viewerId
      || identity.handle.toLowerCase() !== viewer.handle.toLowerCase()
    ) {
      return 'accountChanged'
    }

    const current = await lookup()

    if (typeof current === 'string') {
      return current
    }

    if (current.url && current.url !== url) {
      return 'detached'
    }

    if (signal.aborted) {
      return 'cancelled'
    }

    // Handles can be reassigned. Require both identifiers before storing a portrait.
    if ('peerId' in run) {
      if (
        page
        || profile?.userId !== run.peerId
        || profile.handle?.toLowerCase() !== run.handle.toLowerCase()
      ) {
        return 'invalid'
      }

      await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        deadline => saveCircleAvatar(viewer.viewerId, profile, deadline),
        signal,
      )

      return 'end'
    }

    if (!page || profile || !accept || !draft) {
      return 'invalid'
    }

    const posts = new Map(page.posts.map(post => [post.id, post.time]))
    const incoming = run.source === 'mentions' || run.source === 'notifications'

    if (
      page.posts.some(post => post.time > Date.now() + MAX_CIRCLE_CLOCK_SKEW_MS)
      || page.events.some(
        event =>
          posts.get(event.actionPostId) !== event.occurredAtMs
          || event.peerId === run.ownerId
          || incoming !== (event.direction === 'incoming'),
      )
    ) {
      return 'invalid'
    }

    unresponsivePollCount = 0
    accept(page)
    draft.updatedAtMs = Date.now()
    await withCircleDeadline(
      CIRCLE_OPERATION_TIMEOUT_MS,
      deadline => saveCircle(draft, page, undefined, deadline),
      signal,
    )
    Object.assign(run, draft)
    // Local storage latency must not consume the next page's response window.
    silenceDeadline = Date.now() + silenceMs

    if (run.status !== 'running') {
      return run.status
    }
  }

  return 'limit'
}

/**
 * Serialize sources and preserve all completed transactions on interruption.
 * @param runId - Random scan identifier.
 * @param viewer - Account selected by the extension page.
 * @param range - Requested period, used for early stopping.
 * @param signal - Abort when cancelled or cleared.
 * @param progress - Live checkpoints for the current scan only, bounded by the source count.
 * @param rankings - Shared scheduler for page and portrait requests.
 * @param ownership - Shared evidence for previously opened portraits.
 */
export async function collectCircle(
  runId: string,
  viewer: Viewer,
  range: CircleSourceRun['range'],
  signal: AbortSignal,
  progress: CircleSourceRun[] = [],
  rankings = createCircleQueryScheduler(),
  ownership = createCircleTabOwnership(),
) {
  return withCircleActivations(activated => {
    const session = createCircleTabSession(signal, activated, ownership)

    return collectSources(
      runId,
      viewer,
      range,
      signal,
      progress,
      rankings,
      session,
      ownership,
    ).finally(session.dispose)
  }, ownership)
}

/**
 * @param runId - Unique identifier shared by the scan's temporary tabs.
 * @param viewer - Account selected for collection.
 * @param range - Requested interval.
 * @param signal - Scan cancellation.
 * @param progress - Live source checkpoints.
 * @param rankings - Scheduler for the portrait selection.
 * @param session - Serial tab reuse limited to this scan.
 * @param ownership - Track live visits and takeovers of earlier portrait tabs.
 */
async function collectSources(
  runId: string,
  viewer: Viewer,
  range: CircleSourceRun['range'],
  signal: AbortSignal,
  progress: CircleSourceRun[],
  rankings: ReturnType<typeof createCircleQueryScheduler>,
  session: ReturnType<typeof createCircleTabSession>,
  ownership: CircleTabOwnership,
) {
  for (const source of CIRCLE_SOURCES) {
    if (signal.aborted) {
      return
    }

    const url = getCircleUrl(source, viewer.handle, runId)
    const run: CircleSourceRun = {
      ownerId: viewer.viewerId,
      ownerHandle: viewer.handle,
      runId,
      range,
      source,
      status: 'running',
      updatedAtMs: Date.now(),
      pages: 0,
      posts: 0,
      excluded: 0,
      url,
    }

    progress.push(run)
    let binding: CircleDocumentBinding | undefined

    try {
      await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        deadline => saveCircle(run, undefined, undefined, deadline),
        signal,
      )

      if (!signal.aborted) {
        const visit = await session.open(url)

        if (!visit) {
          run.status = 'error'

          return
        }

        run.tabId = visit.id
        binding = visit.binding
        // A terminal page may be committed before the worker gets to cleanup.
        run.cleanupPending = run.tabId !== undefined
        await withCircleDeadline(
          CIRCLE_OPERATION_TIMEOUT_MS,
          deadline => saveCircle(run, undefined, undefined, deadline),
          signal,
        )
        run.status = await scanCircleSource(
          run,
          viewer,
          url,
          signal,

          binding,
        )
      }
    } catch {
      if (!signal.aborted) {
        logger.warn('Circle source collection failed')
        run.status = 'error'
      }
    } finally {
      run.cleanupPending =
        run.tabId !== undefined
        && run.status !== 'detached'
        && !(await releaseCreatedTab(
          run.tabId,
          url,
          binding,
          ownership,
          signal.aborted || run.status === 'error',
          session.remember,
        ))
        && !ownership.has(run.tabId, url)
      binding?.dispose()

      if (run.cleanupPending && run.tabId !== undefined) {
        ownership.track(run.tabId, url, binding?.state)
      }

      if (signal.aborted) {
        run.status = 'cancelled'
      }

      run.updatedAtMs = Date.now()
      const committed =
        run.tabId !== undefined && !run.cleanupPending
          ? protectCircleTabRelease(run.tabId, url)
          : undefined

      await withCircleDeadline(CIRCLE_OPERATION_TIMEOUT_MS, deadline =>
        saveCircle(run, undefined, committed, deadline),
      )
    }

    if (
      run.status === 'detached'
      && run.tabId !== undefined
      && session.wasActivated(run.tabId)
    ) {
      continue
    }

    if (
      !['end', 'boundary', 'idle', 'timeout', 'invalid', 'limit'].includes(
        run.status,
      )
    ) {
      return
    }
  }

  // Mention entities often carry only a handle. Bound extra X visits per scan.
  if (signal.aborted) {
    return
  }

  const subscriber = `portraits:${runId}`
  const cancel = () => rankings.cancel(subscriber)

  signal.addEventListener('abort', cancel, { once: true })
  const result = await rankings
    .request({ ownerId: viewer.viewerId, range }, subscriber, -1)
    .finally(() => signal.removeEventListener('abort', cancel))

  if (!result || signal.aborted) {
    return
  }

  const { ranking } = result
  const pendingPeerIds = new Set<string>()

  // Only the cancellable portrait operations can end normally on user abort.
  // Final checkpoint writes below use independent deadlines and must still report failures.
  function ignoreCancellation(error: unknown) {
    if (
      !signal.aborted
      || !(error instanceof Error)
      || error.name !== 'AbortError'
    ) {
      throw error
    }
  }

  // Retry each older tab once without blocking unrelated portrait lookups.
  const previous = await withCircleDeadline(
    CIRCLE_OPERATION_TIMEOUT_MS,
    deadline => readAvatarTabs(viewer.viewerId, deadline),
    signal,
  ).catch(ignoreCancellation)

  if (!previous) {
    return
  }

  for (const { tabId, url, peerId } of previous) {
    if (signal.aborted) {
      return
    }

    if (
      ownership.has(tabId, url)
      || (await releaseCircleTab(tabId, url, undefined, ownership))
    ) {
      ownership.retire(tabId, url)
      const committed = protectCircleTabRelease(tabId, url)

      await withCircleDeadline(CIRCLE_OPERATION_TIMEOUT_MS, deadline =>
        removeAvatarTab(viewer.viewerId, tabId, url, committed, deadline),
      )
    } else {
      ownership.track(tabId, url)

      if (peerId) {
        pendingPeerIds.add(peerId)
      }
    }
  }

  // Exclude outstanding lookups before counting the five visits available to this scan.
  const missing = ranking.filter(
    ({ peerId, profile }) =>
      profile?.handle && !profile.avatarUrl && !pendingPeerIds.has(peerId),
  )

  for (const { peerId, profile } of missing.slice(
    0,
    MAX_CIRCLE_PROFILE_VISITS,
  )) {
    if (signal.aborted || !profile?.handle) {
      return
    }

    const handle = profile.handle
    const url = getCircleUrl('profile', handle, runId)
    const visit = await session.open(url).catch(ignoreCancellation)

    if (!visit) {
      return
    }

    const { id, binding } = visit

    let status: CircleSourceRun['status'] = 'error'
    let released: boolean

    try {
      await withCircleDeadline(
        CIRCLE_OPERATION_TIMEOUT_MS,
        deadline =>
          saveAvatarTab(viewer.viewerId, { tabId: id, url, peerId }, deadline),
        signal,
      )
      status = await scanCircleSource(
        { tabId: id, peerId, handle },
        viewer,
        url,
        signal,

        binding,
      )
    } catch (error) {
      ignoreCancellation(error)
    } finally {
      released =
        status === 'detached'
        || (await releaseCreatedTab(
          id,
          url,
          binding,
          ownership,
          signal.aborted || status === 'error',
          session.remember,
        ))
        || ownership.has(id, url)
      binding.dispose()

      // The add may have committed before cancellation delivered its result.
      // Delete by the full visit key even when its completion was never observed.
      if (released) {
        const committed = protectCircleTabRelease(id, url)

        await withCircleDeadline(CIRCLE_OPERATION_TIMEOUT_MS, deadline =>
          removeAvatarTab(viewer.viewerId, id, url, committed, deadline),
        )
      } else {
        ownership.track(id, url, binding.state)
      }
    }

    // Limit each scan to one pending portrait if the receiver cannot be reached.
    if (
      !released
      || (status !== 'end'
        && status !== 'invalid'
        && (status !== 'detached' || !session.wasActivated(id)))
    ) {
      return
    }
  }
}
