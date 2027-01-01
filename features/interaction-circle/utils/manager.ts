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
import {
  readAvatarTabs,
  readCircle,
  readPendingCircleTabs,
  removeAvatarTab,
  saveAvatarTab,
  saveCircle,
  saveCircleAvatar,
} from './repository'
import { findCircleSource, getCircleUrl } from './route'
import type { CircleCapturePage } from '~/schemas/interaction-circle/model'
import type { Viewer } from '~/schemas/shared/viewer'
import type { CircleSourceRun } from './repository'

/**
 * Maximum sequential profile visits after a single timeline scan.
 */
const MAX_CIRCLE_PROFILE_VISITS = 5
/**
 * Shared deadline for both tab reads, ownership verification and removal, in milliseconds.
 */
const CIRCLE_CLEANUP_TIMEOUT_MS = 1000
/**
 * The browser cannot cancel an issued removal. Suppress duplicates until it settles.
 */
const removingTabIds = new Set<number>()
/**
 * Delay between top-frame polls in milliseconds.
 */
const CIRCLE_POLL_INTERVAL_MS = 650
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
 * A failed lookup alone does not establish that the user closed a tab.
 * @param tabId - Browser-assigned tab ID.
 * @param url - Expected target of any pending navigation.
 * @param signal - Prevent fallback queries after cancellation or timeout.
 * @returns An inactive tab, a confirmed loss of ownership, or a retryable lookup error.
 */
async function readCircleTab(tabId: number, url: string, signal: AbortSignal) {
  const tab = await browser.tabs.get(tabId).catch(() => undefined)

  let current = tab

  if (!current) {
    // A pending browser lookup can reject after its caller has stopped waiting.
    if (signal.aborted) {
      return 'error'
    }

    try {
      current = (await browser.tabs.query({})).find(item => item.id === tabId)
    } catch {
      return 'error'
    }
  }

  if (
    !current
    || current.active
    || current.incognito
    || (current.pendingUrl && current.pendingUrl !== url)
    || (!current.pendingUrl
      && current.url
      && current.url !== 'about:blank'
      && current.url !== url)
  ) {
    return 'detached'
  }

  // A fallback snapshot can establish takeover, but cannot authorize a close or a write.
  return tab ?? 'error'
}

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
 * Release only an untouched, inactive temporary document.
 * @param tabId - Browser-assigned tab ID.
 * @param url - Original route including the random fragment.
 * @param startupSignal - Shared deadline for all tabs during startup recovery.
 * @returns True when the tab is gone or the checkpoint has no valid ownership claim,
 * false for a transient failure.
 */
export async function closeCircleTab(
  tabId: number,
  url: string,
  startupSignal?: AbortSignal,
) {
  if (startupSignal?.aborted || removingTabIds.has(tabId)) {
    return false
  }

  let marker: string

  try {
    marker = new URL(url).hash
  } catch {
    return true
  }

  // A checkpoint without a valid scan marker cannot establish ownership.
  if (!findCircleSource(marker)) {
    return true
  }

  const controller = new AbortController()
  const { signal } = controller
  const abort = () => controller.abort()
  const timer = setTimeout(abort, CIRCLE_CLEANUP_TIMEOUT_MS)

  // Chrome 111–115 need explicit cancellation forwarding instead of AbortSignal.any().
  startupSignal?.addEventListener('abort', abort, { once: true })

  try {
    // Recheck navigation and activation after the document confirms ownership.
    for (const phase of ['verify', 'remove'] as const) {
      const tab = await raceWithSignal(
        readCircleTab(tabId, url, signal),
        signal,
      )

      if (typeof tab === 'string') {
        return tab === 'detached'
      }

      // The initial empty document may precede the browser reporting a pending URL.
      if (
        tab.pendingUrl
        || (tab.url === 'about:blank' && tab.status === 'loading')
      ) {
        return false
      }

      if (tab.url && tab.url !== url) {
        return true
      }

      if (phase === 'verify') {
        // The content script remembers activation after the tab becomes hidden again.
        const verified: unknown = await raceWithSignal(
          browser.tabs.sendMessage(
            tabId,
            { type: CIRCLE_MESSAGES.poll, marker, url, verify: true },
            { frameId: 0 },
          ),
          signal,
        )

        if (verified !== marker) {
          // A missing receiver can be temporary. Explicit refusal ends ownership.
          return verified != null
        }
      }
    }

    if (signal.aborted || removingTabIds.has(tabId)) {
      return false
    }

    const removal = browser.tabs.remove(tabId)

    removingTabIds.add(tabId)
    await raceWithSignal(
      removal.finally(() => removingTabIds.delete(tabId)),
      signal,
    )

    return true
  } catch {
    return false
  } finally {
    startupSignal?.removeEventListener('abort', abort)
    clearTimeout(timer)
  }
}

/**
 * Give loading documents two more poll intervals to register their receivers.
 * @param ownerId - Account whose checkpoints are about to be deleted.
 */
export async function retryCircleTabCleanup(ownerId: string) {
  const pending = await readPendingCircleTabs(ownerId)

  await Promise.allSettled(
    pending.map(async ({ tabId, url }) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        await new Promise(resolve =>
          setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS),
        )

        if (await closeCircleTab(tabId, url)) {
          return
        }
      }
    }),
  )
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
 * @returns Reason for leaving the source.
 */
async function scanCircleSource(
  run: CircleSourceRun | { tabId: number; peerId: string; handle: string },
  viewer: Viewer,
  url: string,
  signal: AbortSignal,
): Promise<CircleSourceRun['status']> {
  const tabId = run.tabId

  if (tabId === undefined) {
    return 'error'
  }

  const marker = new URL(url).hash
  const accept = 'source' in run ? createCircleProgressTracker(run) : undefined
  let unresponsivePollCount = 0
  const silenceMs = (MAX_CIRCLE_SILENT_POLLS + 1) * CIRCLE_POLL_INTERVAL_MS
  let silenceDeadline = Date.now() + silenceMs

  // Limit unresponsive pages to about 20 seconds and busy sources to about five minutes.
  for (let tick = 0; tick < MAX_CIRCLE_POLL_ATTEMPTS; tick++) {
    await new Promise(resolve => setTimeout(resolve, CIRCLE_POLL_INTERVAL_MS))

    if (signal.aborted) {
      return 'cancelled'
    }

    const tab = await raceWithSignal(
      readCircleTab(tabId, url, signal),
      signal,
    ).catch(() => 'cancelled' as const)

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
      response = await waitForCircleReply(
        browser.tabs.sendMessage(
          tabId,
          {
            type: CIRCLE_MESSAGES.poll,
            marker,
            url,
            ownerId: viewer.viewerId,
            scroll: 'source' in run && run.pages > 0,
            // Periodically back up to retrigger the page's load sentinel.
            retry: unresponsivePollCount % CIRCLE_SCROLL_RETRY_INTERVAL === 0,
          },
          { frameId: 0 },
        ),
        remainingMs,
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

    const current = await raceWithSignal(
      readCircleTab(tabId, url, signal),
      signal,
    ).catch(() => 'cancelled' as const)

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

      await saveCircleAvatar(viewer.viewerId, profile)

      return 'end'
    }

    if (!page || profile || !accept) {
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
    run.updatedAtMs = Date.now()
    await saveCircle(run, page)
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
 */
export async function collectCircle(
  runId: string,
  viewer: Viewer,
  range: CircleSourceRun['range'],
  signal: AbortSignal,
  progress: CircleSourceRun[] = [],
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

    try {
      await saveCircle(run)

      if (!signal.aborted) {
        run.tabId = (await browser.tabs.create({ active: false, url })).id
        // A terminal page may be committed before the worker gets to cleanup.
        run.cleanupPending = run.tabId !== undefined
        await saveCircle(run)
        run.status = await scanCircleSource(run, viewer, url, signal)
      }
    } catch {
      logger.warn('Circle source collection failed')
      run.status = 'error'
    } finally {
      run.cleanupPending =
        run.tabId !== undefined
        && run.status !== 'detached'
        && !(await closeCircleTab(run.tabId, url))

      if (signal.aborted) {
        run.status = 'cancelled'
      }

      run.updatedAtMs = Date.now()
      await saveCircle(run)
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
  const { ranking } = await readCircle({ ownerId: viewer.viewerId, range })
  const pendingPeerIds = new Set<string>()
  const legacyHandles = new Set<string>()

  // Retry each older tab once without blocking unrelated portrait lookups.
  for (const { tabId, url, peerId } of await readAvatarTabs(viewer.viewerId)) {
    if (signal.aborted) {
      return
    }

    if (await closeCircleTab(tabId, url)) {
      await removeAvatarTab(viewer.viewerId, tabId, url)
    } else if (peerId) {
      pendingPeerIds.add(peerId)
    } else {
      // Older checkpoints only contain the original X profile route.
      legacyHandles.add(new URL(url).pathname.slice(1).toLowerCase())
    }
  }

  // Exclude outstanding lookups before counting the five visits available to this scan.
  const missing = ranking.filter(
    ({ peerId, profile }) =>
      profile?.handle
      && !profile.avatarUrl
      && !pendingPeerIds.has(peerId)
      && !legacyHandles.has(profile.handle.toLowerCase()),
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
    const { id } = await browser.tabs.create({ active: false, url })

    if (id === undefined) {
      return
    }

    let status: CircleSourceRun['status'] = 'error'
    let hasCheckpoint = false
    let released: boolean

    try {
      await saveAvatarTab(viewer.viewerId, { tabId: id, url, peerId })
      hasCheckpoint = true
      status = await scanCircleSource(
        { tabId: id, peerId, handle },
        viewer,
        url,
        signal,
      )
    } finally {
      released = status === 'detached' || (await closeCircleTab(id, url))

      if (hasCheckpoint && released) {
        await removeAvatarTab(viewer.viewerId, id, url)
      }
    }

    // Limit each scan to one newly stranded tab if the browser cannot close it.
    if (!released || (status !== 'end' && status !== 'invalid')) {
      return
    }
  }
}
