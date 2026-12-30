import * as v from 'valibot'
import { browser } from '#imports'
import { RESUME_MODES } from '~/constants/display'
import { summarizeDownloads } from '~/features/browsing-history/utils/downloadLinks'
import { formatDay } from '~/features/browsing-history/utils/filters'
import {
  countVisits,
  expireVisits,
  getDefaults,
  linkDownloads,
  openHistory,
  queryVisits,
  readTasks,
  recordVisit,
  updateHistory,
  updateVisitMedia,
} from '~/features/browsing-history/utils/repository'
import { getSource } from '~/features/browsing-history/utils/viewer'
import { clearReadRecords } from '~/features/browsing/utils/clear'
import { compareDuplicates } from '~/features/browsing/utils/duplicateStore'
import {
  getReadingSource,
  ReadingSchema,
} from '~/features/browsing/utils/model'
import {
  initializeReadPosts,
  updateActivity,
} from '~/features/browsing/utils/repository'
import { downloadRecords } from '~/features/downloads/utils/downloadRecords'
import { ACTIVITY_ACTIONS } from '~/schemas/browsing-history/activity'
import { HISTORY_CHANGES } from '~/schemas/browsing-history/changes'
import { HistoryRequestSchema } from '~/schemas/browsing-history/messages'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import { StoredDownloadRecordSchema } from '~/schemas/download/record'
import { extractPostIdFromUrl, isXUrl } from '~/utils/video/identity'
import {
  getSourceTab,
  openSource,
  openTimeline,
  readTab,
  readTabs,
} from './historyTabs'
import type { DownloadRecord } from '~/features/downloads/types'
import type { HistoryChange } from '~/schemas/browsing-history/changes'
import type {
  BrowsingHistoryPreferences,
  VisitRange,
} from '~/schemas/browsing-history/model'
import type { Sender } from './historyTabs'

/**
 * Notifies extension views without publishing visit content to page scripts.
 */
function notify(viewerId: string, change: HistoryChange) {
  browser.runtime
    .sendMessage({ type: HISTORY_MESSAGES.changed, viewerId, change })
    .catch(() => undefined)
}

/**
 * Capture consent before linking reserved downloads to the current viewer.
 * @param sender - Extension context requesting the download.
 * @param retryId - Existing queue or download ID to check on a retry.
 * @returns A reservation callback when history is enabled for the viewer.
 */
export async function createHistoryReservationHandler(
  sender: Sender,
  retryId?: number,
) {
  if (sender.frameId || sender.tab?.incognito) {
    return
  }

  const tab = await readTab(await getSourceTab(sender))

  if (!tab) {
    return
  }

  const db = await openHistory()
  const prefs = await db.get('meta', tab.viewerId)

  if (!prefs?.enabled || prefs.paused) {
    return
  }

  // Retry requests can originate from the global queue under a different X account.
  if (
    retryId !== undefined
    && !(await readStoredViewerTasks(tab.viewerId)).some(
      task => task.id === retryId || task.queueId === retryId,
    )
  ) {
    return
  }

  return async (records: DownloadRecord[]) => {
    if (!records.length || (await readTab(tab.id))?.viewerId !== tab.viewerId) {
      return
    }

    await linkDownloads(prefs, records)
    notify(tab.viewerId, HISTORY_CHANGES.links)
  }
}

/**
 * Parses stored queue rows defensively, including legacy entries.
 * @param viewerId - Account whose download links should be read.
 * @returns Linked tasks for the requested viewer.
 */
async function readStoredViewerTasks(viewerId: string) {
  const records = await downloadRecords.getValue()

  return readTasks(
    viewerId,
    records.flatMap(record => {
      const result = v.safeParse(StoredDownloadRecordSchema, record)

      return result.success ? [result.output] : []
    }),
  )
}

/**
 * Persists a revision before notifying content scripts to discard stale timers.
 */
async function announceChange(viewerId: string, range?: VisitRange) {
  const tabs = await readTabs()

  await Promise.all(
    tabs
      .filter(tab => tab.viewerId === viewerId)
      .map(tab =>
        browser.tabs
          .sendMessage(
            tab.id,
            { type: HISTORY_MESSAGES.invalidate, viewerId, range },
            { frameId: 0 },
          )
          .catch(() => undefined),
      ),
  )
  notify(viewerId, HISTORY_CHANGES.scope)

  return true
}

/**
 * Separate allowlist for history reads, settings writes, and content-only observations.
 *
 * @param message - Untrusted runtime request.
 * @param sender - Browser-provided origin and tab metadata.
 * @param readSnapshot - Live queue reader reserved for the history page.
 * @returns The validated operation result or false when rejected.
 */
export async function handleHistory(
  message: unknown,
  sender: Sender,
  readSnapshot?: () => Promise<DownloadRecord[]>,
) {
  if (
    sender.id !== browser.runtime.id
    || sender.frameId
    || sender.tab?.incognito
  ) {
    return false
  }

  const parsed = v.safeParse(HistoryRequestSchema, message)

  if (!parsed.success) {
    return false
  }

  const request = parsed.output
  const url = sender.url?.split(/[?#]/)[0]
  const popup = url === browser.runtime.getURL('/popup.html')
  const options = url === browser.runtime.getURL('/options.html')
  const history = url === browser.runtime.getURL('/browsing-history.html')
  // Chromium can keep the injection URL in sender.url after X changes routes.
  // Verify the original origin and use the browser's current tab for the route.
  const route = sender.tab?.url ?? sender.url
  const source = getSource(route)
  const content =
    isXUrl(sender.url)
    && isXUrl(route)
    && new URL(sender.url).origin === new URL(route).origin
    && !!source
    && sender.tab?.id !== undefined
    && sender.frameId === 0

  if (request.type === HISTORY_MESSAGES.author) {
    const tab = content && (await readTab(sender.tab?.id))

    if (!tab || tab.viewerId !== request.viewerId) {
      return false
    }

    return openTimeline(tab.viewerId, `@${request.author}`)
  }

  if (
    request.type === HISTORY_MESSAGES.open
    || request.type === HISTORY_MESSAGES.links
  ) {
    if (!popup && !content) {
      return false
    }

    const tab = await readTab(await getSourceTab(sender))

    if (request.type === HISTORY_MESSAGES.links) {
      if (!tab) {
        return []
      }

      await expireVisits(tab.viewerId)

      return (await readStoredViewerTasks(tab.viewerId)).map(
        ({ id, startedAt }) => ({
          id,
          startedAt,
        }),
      )
    }

    if (request.downloadId === undefined) {
      return openTimeline(tab?.viewerId)
    }

    if (!tab) {
      return false
    }

    await expireVisits(tab.viewerId)
    const task = (await readStoredViewerTasks(tab.viewerId)).find(
      item =>
        item.id === request.downloadId && item.startedAt === request.startedAt,
    )

    return task ? openTimeline(tab.viewerId, task.postId) : false
  }

  if (
    request.type === HISTORY_MESSAGES.pause
    || request.type === HISTORY_MESSAGES.scope
    || request.type === HISTORY_MESSAGES.duplicates
    || request.type === HISTORY_MESSAGES.activity
    || 'event' in request
  ) {
    if (!content) {
      return false
    }

    const tab = await readTab(sender.tab?.id)

    if (!tab) {
      return false
    }

    if (request.type === HISTORY_MESSAGES.duplicates) {
      const surface = route && getReadingSource(route)

      if (
        tab.viewerId !== request.viewerId
        || tab.source !== source
        || (surface !== 'home' && surface !== 'lists')
      ) {
        return false
      }

      const prefs = v.parse(
        ReadingSchema,
        (await browser.storage.local.get('reading'))['reading'] ?? {},
      )

      if (
        !prefs.duplicates
        || prefs.scope !== request.scope
        || request.rows.some(row => row.keys.some(({ rule }) => !prefs[rule]))
      ) {
        return false
      }

      return compareDuplicates(tab.viewerId, request.scope, request.rows)
    }

    if (request.type === HISTORY_MESSAGES.activity) {
      const { operation, viewerId } = request

      if (tab.viewerId !== viewerId || tab.source !== source) {
        return false
      }

      if (
        operation.action === ACTIVITY_ACTIONS.resume
        || operation.action === ACTIVITY_ACTIONS.save
      ) {
        const values = await browser.storage.local.get([
          'player.enabled',
          'player.resume',
        ])

        if (
          values['player.enabled'] !== true
          || (values['player.resume'] !== RESUME_MODES.auto
            && values['player.resume'] !== RESUME_MODES.ask)
          || (operation.action === ACTIVITY_ACTIONS.save
            && Math.abs(Date.now() - operation.at) > 30000)
        ) {
          return false
        }

        return updateActivity(viewerId, operation)
      }

      const prefs = v.parse(
        ReadingSchema,
        (await browser.storage.local.get('reading'))['reading'] ?? {},
      )

      if (
        operation.action === ACTIVITY_ACTIONS.position
        || operation.action === ACTIVITY_ACTIONS.bookmark
      ) {
        if (!prefs.reader || !prefs.layout.remember || sender.tab?.incognito) {
          return false
        }

        return updateActivity(viewerId, operation)
      }

      const surface = route && getReadingSource(route)

      if (
        !prefs.enabled
        || !surface
        || !prefs[surface]
        || (!sender.tab?.active && operation.action !== ACTIVITY_ACTIONS.lookup)
      ) {
        return false
      }

      if (operation.action === ACTIVITY_ACTIONS.clearRead) {
        await clearReadRecords(viewerId)

        return true
      }

      // A menu action can race the initial lookup. Finish importing before
      // applying an explicit unmark so a late import cannot undo it.
      await initializeReadPosts(viewerId, prefs.days)

      return updateActivity(viewerId, operation, prefs.days)
    }

    if (request.type === HISTORY_MESSAGES.pause) {
      if (tab.viewerId !== request.viewerId || !sender.tab?.active) {
        return false
      }

      // A page can only pause an already enabled account. Keep all other
      // preferences and reject concurrent writes using the stored revision.
      const prefs = await (await openHistory()).get('meta', tab.viewerId)

      if (
        !prefs?.enabled
        || prefs.paused === request.paused
        || !(await updateHistory({ ...prefs, paused: request.paused }))
      ) {
        return false
      }

      return announceChange(tab.viewerId)
    }

    if (request.type === HISTORY_MESSAGES.scope) {
      // The first route-change callback can precede the browser's tab URL update.
      if (
        request.viewerId !== tab.viewerId
        || (tab.source !== source
          && getSource((await browser.tabs.get(tab.id)).url) !== tab.source)
      ) {
        return false
      }

      return (await (await openHistory()).get('meta', tab.viewerId)) ?? null
    }

    const { event } = request

    if (
      !sender.tab?.active
      || tab.source !== source
      || tab.viewerId !== event.viewerId
      || event.source !== source
      // Only new observations have a 30-second delivery window. Media updates
      // must match the original timestamp already held in IndexedDB.
      || (request.type === HISTORY_MESSAGES.record
        && (Math.abs(event.at - Date.now()) > 30000
          || (request.event.action === 'open'
            && (tab.postId !== event.postId
              || extractPostIdFromUrl(route) !== event.postId))))
    ) {
      return false
    }

    try {
      const ok =
        request.type === HISTORY_MESSAGES.media
          ? await updateVisitMedia(request.event)
          : await recordVisit(request.event)

      if (ok) {
        notify(tab.viewerId, HISTORY_CHANGES.visit)
      }

      return ok
    } catch (error) {
      notify(tab.viewerId, HISTORY_CHANGES.error)

      throw error
    }
  }

  if (!history && !options) {
    return false
  }

  const db = await openHistory()

  if (request.type === HISTORY_MESSAGES.accounts) {
    const accounts = new Map(
      (await db.getAll('meta')).map(prefs => [
        prefs.viewerId,
        { ...prefs, connected: false },
      ]),
    )

    for (const { viewerId, handle } of await readTabs()) {
      const prefs = accounts.get(viewerId) ?? getDefaults({ viewerId, handle })

      accounts.set(viewerId, { ...prefs, handle, connected: true })
    }

    return [...accounts.values()]
  }

  if (request.type === HISTORY_MESSAGES.save) {
    const prefs = request.preferences
    const { viewerId } = prefs
    const old = await db.get('meta', viewerId)

    if (
      history
      && (!old
        || !old.enabled
        || request.clear
        || Object.keys(old).some(
          key =>
            key !== 'paused'
            && key !== 'handle'
            && Reflect.get(old, key) !== Reflect.get(prefs, key),
        ))
    ) {
      return false
    }

    if (
      (!old || old.handle !== prefs.handle || (prefs.enabled && !old.enabled))
      && !(await readTabs()).some(
        tab => tab.viewerId === viewerId && tab.handle === prefs.handle,
      )
    ) {
      return false
    }

    const range = request.clear
      ? {}
      : old && prefs.days < old.days
        ? { to: formatDay(Date.now(), -prefs.days) }
        : undefined

    if (!(await updateHistory(prefs, range, request.expected))) {
      return false
    }

    return announceChange(viewerId, request.clear ? {} : undefined)
  }

  const { viewerId } = request

  const readViewerTasks = async () =>
    readSnapshot
      ? readTasks(viewerId, await readSnapshot())
      : readStoredViewerTasks(viewerId)

  if (request.type === HISTORY_MESSAGES.tasks) {
    return history ? readViewerTasks() : false
  }

  await expireVisits(viewerId)

  if (request.type === HISTORY_MESSAGES.count) {
    return countVisits(viewerId, request.range)
  }

  if (request.type === HISTORY_MESSAGES.delete) {
    if (history && (!request.range.postId || request.field)) {
      return false
    }

    const prefs: BrowsingHistoryPreferences | undefined = await db.get(
      'meta',
      viewerId,
    )

    if (
      !prefs
      || !(await updateHistory(
        prefs,
        request.range,
        request.expected,
        request.field,
      ))
    ) {
      return false
    }

    return announceChange(viewerId, request.field ? undefined : request.range)
  }

  if (!history) {
    return false
  }

  if (request.type === HISTORY_MESSAGES.query) {
    return queryVisits(
      viewerId,
      request.filters,
      await readViewerTasks(),
      request.cursor,
    )
  }

  const visit = await db.get('visits', [viewerId, request.day, request.postId])

  if (!visit) {
    return 'absent'
  }

  if (request.type === HISTORY_MESSAGES.locate) {
    const source = request.source ?? visit.source
    const bookmark = await db.get('positions', [viewerId, source])

    if (
      !bookmark
      || bookmark.key[1] !== visit.day
      || bookmark.key[2] !== visit.postId
    ) {
      return 'absent'
    }

    return openSource({ ...visit, source }, true)
  }

  const { completed } = summarizeDownloads(visit, await readViewerTasks())

  return openSource(visit, false, [...completed])
}
