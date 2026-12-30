import { openDB } from 'idb'
import { openHistory } from '~/features/browsing-history/utils/database'
import {
  ACTIVITY_ACTIONS,
  MAINTENANCE_ACTIONS,
} from '~/schemas/browsing-history/activity'
import { canResume } from './model'
import type { DBSchema, IDBPDatabase } from 'idb'
import type { MaintenanceAction } from '~/schemas/browsing-history/activity'
import type { Activity } from './model'

/**
 * Tab operations and local maintenance commands handled by the same stores.
 */
type ActivityAction = Activity['action'] | MaintenanceAction

/**
 * Operations on saved reader positions.
 */
const POSITION_ACTIONS: ReadonlySet<ActivityAction> = new Set([
  ACTIVITY_ACTIONS.bookmark,
  ACTIVITY_ACTIONS.position,
  MAINTENANCE_ACTIONS.clearPositions,
  MAINTENANCE_ACTIONS.countPositions,
])

/**
 * Operations on saved playback times.
 */
const PLAYBACK_ACTIONS: ReadonlySet<ActivityAction> = new Set([
  ACTIVITY_ACTIONS.save,
  ACTIVITY_ACTIONS.resume,
  MAINTENANCE_ACTIONS.countProgress,
  MAINTENANCE_ACTIONS.clearProgress,
])

/**
 * Operations that delete every account record in the selected store.
 */
const CLEAR_ACTIONS: ReadonlySet<ActivityAction> = new Set([
  ACTIVITY_ACTIONS.clearRead,
  MAINTENANCE_ACTIONS.clearProgress,
  MAINTENANCE_ACTIONS.clearPositions,
])

/**
 * Writes that can increase the number of retained records.
 */
const WRITE_ACTIONS: ReadonlySet<ActivityAction> = new Set([
  ACTIVITY_ACTIONS.mark,
  ACTIVITY_ACTIONS.save,
  ACTIVITY_ACTIONS.bookmark,
])

/**
 * Settings requests for the number of retained entries.
 */
const COUNT_ACTIONS: ReadonlySet<ActivityAction> = new Set([
  MAINTENANCE_ACTIONS.countRead,
  MAINTENANCE_ACTIONS.countProgress,
  MAINTENANCE_ACTIONS.countPositions,
])

/**
 * Independent stores share a chronological index within each account.
 */
interface ActivityDatabase extends DBSchema {
  /**
   * Fraction of the reading surface traversed from a specific entry post.
   */
  positions: {
    key: [string, string]
    value: {
      viewerId: string
      id: string
      branch: string
      ratio: number
      at: number
    }
    indexes: { recent: [string, number] }
  }
  /**
   * Remember initialization so a later clear never reimports the old history.
   */
  initialized: { key: string; value: true }
  /**
   * Only identifiers and the most recent read timestamp.
   */
  read: {
    key: [string, string]
    value: { viewerId: string; id: string; at: number }
    indexes: { recent: [string, number] }
  }
  /**
   * Last deliberate playback position, in seconds.
   */
  progress: {
    key: [string, string]
    value: Extract<Activity, { action: typeof ACTIVITY_ACTIONS.save }> & {
      viewerId: string
    }
    indexes: { recent: [string, number] }
  }
}

/**
 * Reuse a connection across concurrent timeline requests.
 */
let connection: Promise<IDBPDatabase<ActivityDatabase>> | undefined

/**
 * Open extension-owned storage independently of browsing history consent.
 * @returns Local activity database.
 */
async function openActivity() {
  connection ??= openDB<ActivityDatabase>('x-toolkit-activity', 2, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('initialized')) {
        db.createObjectStore('initialized')
      }

      for (const name of ['read', 'progress', 'positions'] as const) {
        if (db.objectStoreNames.contains(name)) {
          continue
        }

        db.createObjectStore(name, { keyPath: ['viewerId', 'id'] }).createIndex(
          'recent',
          ['viewerId', 'at'],
        )
      }
    },
    terminated() {
      connection = undefined
    },
  }).catch(error => {
    connection = undefined

    throw error
  })

  return connection
}

/**
 * Seed read marks once from enabled history without copying excerpts or media.
 * @param viewerId - Verified viewer on the first eligible timeline.
 * @param days - Maximum age in days for imported marks.
 */
export async function initializeReadPosts(viewerId: string, days: number) {
  const db = await openActivity()

  if (await db.get('initialized', viewerId)) {
    return
  }

  const history = await openHistory()
  const prefs = await history.get('meta', viewerId)
  const latest = new Map<string, number>()

  if (prefs?.enabled && !prefs.paused) {
    const cutoff = Date.now() - Math.min(days, prefs.days) * 86400000
    const range = IDBKeyRange.bound([viewerId, cutoff], [viewerId, Infinity])
    const index = history.transaction('visits').store.index('recent')
    // Stop once the newest distinct posts fill the account's read quota.
    let cursor = await index.openKeyCursor(range, 'prev')

    while (cursor && latest.size < 50000) {
      const [, at, id] = cursor.key

      if (!latest.has(id)) {
        latest.set(id, at)
      }

      cursor = await cursor.continue()
    }
  }

  // Concurrent first visits must not resurrect marks cleared in another tab.
  const tx = db.transaction(['initialized', 'read'], 'readwrite')
  const initialized = tx.objectStore('initialized')

  if (!(await initialized.get(viewerId))) {
    await initialized.put(true, viewerId)
    await Promise.all(
      [...latest].map(([id, at]) =>
        tx.objectStore('read').put({ viewerId, id, at }),
      ),
    )
  }

  await tx.done
}

/**
 * Serialize changes across tabs and enforce per-account retention in the same transaction.
 * @param viewerId - Verified account.
 * @param operation - Lookup, mutation or settings maintenance.
 * @param days - Reading retention in days. Progress always expires after 90 days.
 * @returns Matching identifiers, saved seconds or reading fraction, count or acknowledgment.
 */
export async function updateActivity(
  viewerId: string,
  operation:
    | Activity
    | {
        action: MaintenanceAction
      },
  days = 30,
) {
  const db = await openActivity()

  if (operation.action === ACTIVITY_ACTIONS.clearRead) {
    await db.put('initialized', true, viewerId)
  }

  const positions = POSITION_ACTIONS.has(operation.action)
  const progress = positions || PLAYBACK_ACTIONS.has(operation.action)
  const tx = db.transaction(
    positions ? 'positions' : progress ? 'progress' : 'read',
    'readwrite',
  )
  const store = tx.store
  const recent = store.index('recent')
  const range = IDBKeyRange.bound([viewerId], [viewerId, Infinity])
  const now = Date.now()
  const cutoff = now - (progress ? 90 : days) * 86400000
  const shouldClear = CLEAR_ACTIONS.has(operation.action)

  if (shouldClear) {
    // Primary keys use decimal strings. Delete the account in one request
    // instead of enumerating up to 50,000 keys and issuing separate deletes.
    await store.delete(IDBKeyRange.bound([viewerId], [viewerId, '\u{FFFF}']))
  } else {
    const expired = await recent.getAllKeys(
      IDBKeyRange.bound([viewerId], [viewerId, cutoff]),
    )

    await Promise.all(expired.map(key => store.delete(key)))
  }

  let result:
    | boolean
    | number
    | string[]
    | { branch: string; ratio: number }
    | null = true

  if (operation.action === ACTIVITY_ACTIONS.bookmark) {
    await tx.objectStore('positions').put({
      viewerId,
      id: operation.id,
      at: now,
      branch: operation.branch,
      ratio: operation.ratio,
    })
  } else if (operation.action === ACTIVITY_ACTIONS.position) {
    const row = await tx.objectStore('positions').get([viewerId, operation.id])

    result = row ? { branch: row.branch, ratio: row.ratio } : null
  } else if (operation.action === ACTIVITY_ACTIONS.lookup) {
    const keys = await Promise.all(
      operation.ids.map(id => store.getKey([viewerId, id])),
    )

    result = keys.flatMap(key => (key ? [key[1]] : []))
  } else if (
    operation.action === ACTIVITY_ACTIONS.mark
    || operation.action === ACTIVITY_ACTIONS.unmark
  ) {
    await Promise.all(
      operation.ids.map(id =>
        operation.action === ACTIVITY_ACTIONS.mark
          ? tx.objectStore('read').put({ viewerId, id, at: now })
          : store.delete([viewerId, id]),
      ),
    )
  } else if (
    operation.action === ACTIVITY_ACTIONS.resume
    || operation.action === ACTIVITY_ACTIONS.save
  ) {
    const key: [string, string] = [viewerId, operation.id]
    const old = await store.get(key)

    if (operation.action === ACTIVITY_ACTIONS.resume) {
      result = old && 'time' in old ? old.time : null
    } else if (!old || old.at <= operation.at) {
      if (canResume(operation.time, operation.duration)) {
        await tx.objectStore('progress').put({ ...operation, viewerId })
      } else {
        await store.delete(key)
      }
    }
  }

  if (WRITE_ACTIONS.has(operation.action)) {
    const excess = (await recent.count(range)) - (progress ? 2000 : 50000)

    if (excess > 0) {
      const keys = await recent.getAllKeys(range, excess)

      await Promise.all(keys.map(key => store.delete(key)))
    }
  }

  if (COUNT_ACTIONS.has(operation.action)) {
    result = await recent.count(range)
  }

  await tx.done

  return result
}

/**
 * Find accounts with retained data even when no X tab is open.
 * @param name - Kind of local activity to manage.
 * @returns Distinct viewer IDs without loading record contents.
 */
export async function readActivityAccounts(
  name: 'read' | 'progress' | 'positions',
) {
  const db = await openActivity()
  const ids: string[] = []
  let cursor = await db.transaction(name).store.openKeyCursor()

  while (cursor) {
    const id = cursor.key[0]

    ids.push(id)
    cursor = await cursor.continue([id, '\u{FFFF}'])
  }

  return ids
}
