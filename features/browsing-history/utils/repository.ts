import { getRange, openHistory } from './database'
import { createDownloadLink, resolveLinkedTask } from './downloadLinks'
import { formatDay } from './filters'
import type { IDBPDatabase, IDBPTransaction } from 'idb'
import type { DownloadRecord } from '~/features/downloads'
import type { HistoryField } from '~/schemas/browsing-history/changes'
import type { VisitMedia } from '~/schemas/browsing-history/messages'
import type {
  BrowsingHistoryPreferences,
  LinkedTask,
  Observation,
  Visit,
  VisitRange,
} from '~/schemas/browsing-history/model'
import type { Viewer } from '~/schemas/shared/viewer'
import type { HistoryDatabase } from '../types'

export { queryVisits } from './query'
export { openHistory } from './database'

/**
 * Defaults are never persisted by discovering a signed-in account.
 */
export function getDefaults(viewer: Viewer): BrowsingHistoryPreferences {
  return {
    ...viewer,
    enabled: false,
    paused: false,
    excerpts: true,
    playback: false,
    days: 30,
    revision: 0,
  }
}

/**
 * All writes acquire the same stores so an older observation cannot cross a clear.
 */
function beginWrite(db: IDBPDatabase<HistoryDatabase>) {
  return db.transaction(
    ['visits', 'positions', 'meta', 'downloadLinks'],
    'readwrite',
  )
}

/**
 * Transaction covering dependent rows.
 */
type HistoryWrite = IDBPTransaction<
  HistoryDatabase,
  ('meta' | 'visits' | 'positions' | 'downloadLinks')[],
  'readwrite'
>

/**
 * Removes invalid references without dropping links shared by another day.
 */
async function removeVisits(
  tx: HistoryWrite,
  viewerId: string,
  keys: [string, string, string][],
) {
  const visits = tx.objectStore('visits')
  const links = tx.objectStore('downloadLinks')
  const positions = tx.objectStore('positions')

  await Promise.all(keys.map(key => visits.delete(key)))

  if (!keys.length) {
    return
  }

  for (const key of await positions.getAllKeys(getRange(viewerId))) {
    const target = await positions.get(key)

    if (target && !(await visits.getKey(target.key))) {
      await positions.delete(key)
    }
  }

  const posts = new Set(keys.map(key => key[2]))

  for (const link of await links.getAll(getRange(viewerId))) {
    if (
      posts.has(link.postId)
      && !(await visits.index('post').getKey([viewerId, link.postId]))
    ) {
      await links.delete([viewerId, link.queueId, link.startedAt])
    }
  }
}

/**
 * Retains the most recent calendar days and up to 10,000 daily posts per account.
 */
async function prune(
  tx: HistoryWrite,
  prefs: BrowsingHistoryPreferences,
  limit = 10000,
) {
  const { viewerId, days } = prefs
  const store = tx.objectStore('visits')
  const expired = await store.getAllKeys(
    getRange(viewerId, { to: formatDay(Date.now(), -days) }),
  )

  await removeVisits(tx, viewerId, expired)
  const extra = (await store.count(getRange(viewerId))) - limit

  if (extra > 0) {
    await removeVisits(
      tx,
      viewerId,
      await store.index('recent').getAllKeys(getRange(viewerId), extra),
    )
  }
}

/**
 * Expires old data even for paused and disabled accounts.
 */
export async function expireVisits(viewerId?: string, limit?: number) {
  const db = await openHistory()
  const tx = beginWrite(db)

  for (const prefs of await tx.objectStore('meta').getAll(viewerId)) {
    await prune(tx, prefs, limit)
  }

  await tx.done
}

/**
 * Applies the current consent at commit time, merging out-of-order observations.
 */
export async function recordVisit(event: Observation) {
  const tx = beginWrite(await openHistory())
  const { revision, at, action, center, ...post } = event
  const { viewerId, postId, source } = post
  const prefs = await tx.objectStore('meta').get(viewerId)

  if (
    !prefs?.enabled
    || prefs.paused
    || revision !== prefs.revision
    || (action === 'play' && !prefs.playback)
  ) {
    return false
  }

  const day = formatDay(at)

  if (day < formatDay(Date.now(), 1 - prefs.days)) {
    return false
  }

  const key: [string, string, string] = [viewerId, day, postId]
  const visits = tx.objectStore('visits')
  const previous = await visits.get(key)
  const isNewer = !previous || previous.last <= at
  const visit: Visit = {
    ...(isNewer ? post : previous),
    day,
    first: Math.min(previous?.first ?? at, at),
    last: Math.max(previous?.last ?? at, at),
    author: isNewer ? (post.author ?? previous?.author) : previous.author,
    media:
      isNewer && post.media.length
        ? post.media
        : (previous?.media ?? post.media),
    excerpt:
      isNewer && prefs.excerpts
        ? (post.excerpt ?? previous?.excerpt)
        : previous?.excerpt,
    opened:
      action === 'open'
        ? Math.max(at, previous?.opened ?? 0)
        : previous?.opened,
    played:
      action === 'play'
        ? Math.max(at, previous?.played ?? 0)
        : previous?.played,
  }

  await visits.put(visit)

  if (center && isNewer && source !== 'detail') {
    const positions = tx.objectStore('positions')
    const old = await positions.get([viewerId, source])

    if (!old || old.at <= at) {
      await positions.put({ key, source, at }, [viewerId, source])
    }
  }

  if (!previous) {
    await prune(tx, prefs)
  }

  await tx.done

  return true
}

/**
 * Applies delayed metadata without moving a bookmark or recreating a removed visit.
 *
 * @param event - Media captured for an already credited foreground visit.
 * @returns Whether that exact visit was still current and writable.
 */
export async function updateVisitMedia(event: VisitMedia) {
  const tx = beginWrite(await openHistory())
  const { viewerId, postId, revision, at, source, media } = event
  const prefs = await tx.objectStore('meta').get(viewerId)
  const day = formatDay(at)

  if (
    !prefs?.enabled
    || prefs.paused
    || prefs.revision !== revision
    || day < formatDay(Date.now(), 1 - prefs.days)
  ) {
    return false
  }

  const visits = tx.objectStore('visits')
  const previous = await visits.get([viewerId, day, postId])

  if (!previous || previous.last !== at || previous.source !== source) {
    return false
  }

  await visits.put({ ...previous, media })
  await tx.done

  return true
}

/**
 * Counts the exact same range used by the confirmation transaction.
 */
export async function countVisits(viewerId: string, range: VisitRange) {
  const db = await openHistory()

  if (!range.postId) {
    return db.count('visits', getRange(viewerId, range))
  }

  const keys = await db.getAllKeysFromIndex('visits', 'post', [
    viewerId,
    range.postId,
  ])

  return keys.filter(
    key =>
      (!range.from || key[1] >= range.from)
      && (!range.to || key[1] <= range.to),
  ).length
}

/**
 * Rejects stale previews before deleting any visits or changing preferences.
 */
export async function updateHistory(
  prefs: BrowsingHistoryPreferences,
  range?: VisitRange,
  expected?: number,
  field?: HistoryField,
) {
  const tx = beginWrite(await openHistory())
  const { viewerId } = prefs
  const meta = tx.objectStore('meta')
  const old = await meta.get(viewerId)

  if ((old?.revision ?? 0) !== prefs.revision) {
    return false
  }

  const visits = tx.objectStore('visits')

  if (range) {
    const keys = (await visits.getAllKeys(getRange(viewerId, range))).filter(
      key => !range.postId || key[2] === range.postId,
    )

    if (keys.length !== expected) {
      return false
    }

    if (field) {
      for (const key of keys) {
        const row = await visits.get(key)

        if (row && row[field]) {
          delete row[field]
          await visits.put(row)
        }
      }
    } else {
      await removeVisits(tx, viewerId, keys)
    }
  }

  if (!prefs.enabled) {
    await tx.objectStore('positions').delete(getRange(viewerId))
  }

  await meta.put({ ...prefs, revision: prefs.revision + 1 })
  await prune(tx, prefs)
  await tx.done

  return true
}

/**
 * Attaches only newly reserved tasks to posts already recorded by this viewer.
 */
export async function linkDownloads(
  prefs: BrowsingHistoryPreferences,
  records: DownloadRecord[],
) {
  const tx = beginWrite(await openHistory())
  const current = await tx.objectStore('meta').get(prefs.viewerId)

  if (
    !current?.enabled
    || current.paused
    || current.revision !== prefs.revision
  ) {
    return
  }

  await prune(tx, current)

  for (const record of records) {
    const link = createDownloadLink(record, prefs.viewerId)

    if (!link) {
      continue
    }

    const visit = await tx
      .objectStore('visits')
      .index('post')
      .get([link.viewerId, link.postId])

    if (visit && visit.first <= link.startedAt) {
      await tx.objectStore('downloadLinks').put(link)
    }
  }

  await tx.done
}

/**
 * Runs after a serialized queue write so stale reads cannot delete newly admitted links.
 */
export async function pruneDownloadLinks(retained: Map<number, number>) {
  const db = await openHistory()
  const tx = db.transaction('downloadLinks', 'readwrite')

  for (const key of await tx.store.getAllKeys()) {
    if (retained.get(key[1]) !== key[2]) {
      await tx.store.delete(key)
    }
  }

  await tx.done
}

/**
 * Resolves only retained tasks without mutating links on a potentially stale read.
 */
export async function readTasks(viewerId: string, records: DownloadRecord[]) {
  const db = await openHistory()
  const tx = db.transaction('downloadLinks')
  const byId = new Map(records.map(record => [record.queueId, record]))
  const tasks: LinkedTask[] = []

  for (const link of await tx.store.getAll(getRange(viewerId))) {
    const task = resolveLinkedTask(link, byId.get(link.queueId))

    if (task) {
      tasks.push(task)
    }
  }

  await tx.done

  return tasks.sort((a, b) => b.startedAt - a.startedAt)
}
