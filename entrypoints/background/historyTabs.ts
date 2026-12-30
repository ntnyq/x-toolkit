import * as v from 'valibot'
import { browser } from '#imports'
import {
  HISTORY_RESULTS,
  HISTORY_WAITING,
} from '~/schemas/browsing-history/changes'
import { TabSchema } from '~/schemas/browsing-history/messages'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { extractPostIdFromUrl, isXUrl } from '~/utils/video/identity'
import type { HistoryResult } from '~/schemas/browsing-history/changes'
import type { Visit } from '~/schemas/browsing-history/model'

/**
 * Browser-supplied provenance, never taken from the message body.
 */
export type Sender = {
  id?: string
  url?: string
  frameId?: number
  /**
   * The browser updates the tab URL across same-document navigation.
   */
  tab?: { id?: number; url?: string; incognito?: boolean; active?: boolean }
}

/**
 * Resolves the live document on demand, including after service worker suspension.
 *
 * @param id - Browser tab ID to query.
 * @returns Confirmed viewer and route, or undefined for an unavailable tab.
 */
export async function readTab(id?: number) {
  if (id === undefined) {
    return
  }

  const reply: unknown = await browser.tabs
    .sendMessage(id, { type: HISTORY_MESSAGES.viewer }, { frameId: 0 })
    .catch(() => null)
  const parsed = v.safeParse(TabSchema, reply)

  if (parsed.success) {
    return {
      ...parsed.output,
      id,
    }
  }
}

/**
 * Querying existing content scripts avoids requiring full tabs or browsing history permissions.
 *
 * @returns Live X tabs with a confirmed viewer.
 */
export async function readTabs() {
  const tabs = await browser.tabs.query({})
  const results = await Promise.all(
    tabs
      .filter(tab => !tab.incognito && !tab.discarded)
      .map(tab => readTab(tab.id)),
  )

  return results.filter(tab => tab !== undefined)
}

/**
 * Associates the popup with the active tab only.
 *
 * @param sender - Browser-supplied origin of the request.
 * @returns The non-private source tab ID when available.
 */
export async function getSourceTab(sender: Sender) {
  if (sender.tab) {
    return sender.tab.incognito ? undefined : sender.tab.id
  }

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })

  if (!tab?.incognito && isXUrl(tab?.url)) {
    return tab?.id
  }
}

/**
 * Focuses a matching history page without discarding its filters or scroll position.
 *
 * @param viewerId - Optional account selected in the timeline.
 * @param filter - Validated post ID or `@handle` for a new filtered timeline.
 * @returns True after opening or focusing the requested timeline.
 */
export async function openTimeline(viewerId?: string, filter?: string) {
  const url =
    browser.runtime.getURL('/browsing-history.html')
    + (viewerId ? `?viewer=${viewerId}` : '')
  const existing = (await browser.tabs.query({})).find(
    tab => !tab.incognito && tab.url?.split('#')[0] === url,
  )

  if (existing?.id !== undefined && !filter) {
    await browser.tabs.update(existing.id, { active: true })
    await browser.windows.update(existing.windowId, { focused: true })
  } else {
    await browser.tabs.create({ url: url + (filter ? `#${filter}` : '') })
  }

  return true
}

/**
 * Rechecks the viewer and route on every handoff. The bounded operation ends after one acknowledgment.
 *
 * @param visit - Original post and viewer to locate.
 * @param locate - Scroll to an existing post instead of opening the media panel.
 * @param completed - Verified one-based positions for an optional media selection.
 * @returns The result of locating the post or opening its panel.
 */
export async function openSource(
  visit: Visit,
  locate: boolean,
  completed: number[] = [],
) {
  const { viewerId, source, postId } = visit
  const tabs = (await readTabs()).filter(tab => tab.viewerId === viewerId)
  // Allow twelve seconds for the original post to load after the user's click.
  const expires = Date.now() + 12000
  const command = { viewerId, postId, expires, completed, media: visit.media }

  if (locate) {
    for (const tab of tabs) {
      if (tab.source !== source) {
        continue
      }

      if (
        (await browser.tabs
          .sendMessage(
            tab.id,
            { ...command, type: HISTORY_MESSAGES.scroll },
            { frameId: 0 },
          )
          .catch(() => false)) === true
      ) {
        const focused = await browser.tabs.update(tab.id, { active: true })

        if (focused) {
          await browser.windows.update(focused.windowId, { focused: true })
        }

        return HISTORY_RESULTS.opened
      }
    }

    return HISTORY_RESULTS.absent
  }

  const existing = tabs.find(tab => tab.postId === postId)
  const target = existing
    ? await browser.tabs.update(existing.id, { active: true })
    : await browser.tabs.create({ url: `https://x.com/i/status/${postId}` })

  if (target?.id === undefined || target.incognito) {
    return HISTORY_RESULTS.cancel
  }

  if (existing) {
    await browser.windows.update(target.windowId, { focused: true })
  }

  let result: HistoryResult = HISTORY_RESULTS.disconnected

  while (Date.now() < expires) {
    const reply: unknown = await browser.tabs
      .sendMessage(
        target.id,
        { ...command, type: HISTORY_MESSAGES.focus },
        { frameId: 0 },
      )
      .catch(() => null)

    if (reply === true) {
      return HISTORY_RESULTS.opened
    }

    if (reply === HISTORY_RESULTS.cancel) {
      return HISTORY_RESULTS.cancel
    }

    if (reply === HISTORY_WAITING) {
      result = HISTORY_RESULTS.cancel
    }

    if (reply === HISTORY_RESULTS.pending || reply === HISTORY_RESULTS.absent) {
      result = reply
    }

    // Space tab readiness probes by 300 ms while X mounts the post.
    await new Promise(resolve => setTimeout(resolve, 300))
    const tab = await browser.tabs.get(target.id).catch(() => undefined)

    if (
      !tab
      || !tab.active
      || (tab.url && extractPostIdFromUrl(tab.url) !== postId)
    ) {
      return HISTORY_RESULTS.cancel
    }
  }

  return result
}
