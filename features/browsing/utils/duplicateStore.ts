import { openDB } from 'idb'
import { browser } from '#imports'
import { DUPLICATE_WINDOWS } from '../constants'
import { matchDuplicate } from './duplicates'
import type { DBSchema } from 'idb'
import type { DuplicateWindow } from '../constants'
import type { Fingerprint } from './duplicates'

/**
 * Only the first occurrence digest and its kind are needed for matching.
 */
type Owner = Pick<Fingerprint, 'owner' | 'repost'>

/**
 * Indexed expiration works even for accounts no longer signed in.
 */
interface DuplicateDatabase extends DBSchema {
  /**
   * Account and rule digest identify the first row in the retention window.
   */
  fingerprints: {
    key: [string, string]
    value: Owner & {
      viewerId: string
      key: string
      at: number
      expires: number
    }
    indexes: { expiry: number }
  }
}

/**
 * Open lazily so session-only comparisons never write to disk.
 */
function openDuplicates() {
  return openDB<DuplicateDatabase>('x-toolkit-duplicates', 1, {
    upgrade(db) {
      db.createObjectStore('fingerprints', {
        keyPath: ['viewerId', 'key'],
      }).createIndex('expiry', 'expires')
    },
  })
}

/**
 * Remove expired entries across accounts at startup and daily.
 */
export async function expireDuplicates() {
  const db = await openDuplicates()

  try {
    const tx = db.transaction('fingerprints', 'readwrite')
    let cursor = await tx.store
      .index('expiry')
      .openCursor(IDBKeyRange.upperBound(Date.now()))

    while (cursor) {
      await cursor.delete()
      cursor = await cursor.continue()
    }

    await tx.done
  } finally {
    db.close()
  }
}

/**
 * Serialize session storage read-modify-write operations across tabs.
 */
let sessionQueue = Promise.resolve()

/**
 * Compare one batch atomically in timeline order.
 * @param viewerId - Verified account from the sending tab.
 * @param scope - Storage lifetime selected in settings.
 * @param rows - Ordered occurrence and rule digests.
 * @returns One collapse reason or null per candidate.
 */
export async function compareDuplicates(
  viewerId: string,
  scope: DuplicateWindow,
  rows: Fingerprint[],
) {
  if (scope === DUPLICATE_WINDOWS.session) {
    const task = sessionQueue.then(async () => {
      const key = `duplicates:${viewerId}`
      const stored = await browser.storage.session.get(key)
      const seen = new Map<string, Owner>(
        stored[key] as [string, Owner][] | undefined,
      )
      const size = seen.size
      const result = rows.map(row => matchDuplicate(seen, row))

      // Bound session storage independently of the number of loaded timelines.
      if (seen.size !== size) {
        await browser.storage.session.set({ [key]: [...seen].slice(-10000) })
      }

      return result
    })

    sessionQueue = task.then(() => {}).catch(() => {})

    return task
  }

  const duration =
    {
      [DUPLICATE_WINDOWS.day]: 1,
      [DUPLICATE_WINDOWS.week]: 7,
      [DUPLICATE_WINDOWS.month]: 30,
    }[scope] * 86400000
  const now = Date.now()
  const db = await openDuplicates()

  try {
    const tx = db.transaction('fingerprints', 'readwrite')
    const seen = new Map<string, Owner>()
    const keys = new Set(rows.flatMap(row => row.keys.map(item => item.key)))

    await Promise.all(
      [...keys].map(async key => {
        const record = await tx.store.get([viewerId, key])

        if (record && record.expires > now && record.at > now - duration) {
          seen.set(key, record)
          keys.delete(key)
        }
      }),
    )
    const result = rows.map(row => matchDuplicate(seen, row))

    for (const key of keys) {
      const first = seen.get(key)

      if (first) {
        await tx.store.put({
          ...first,
          viewerId,
          key,
          at: now,
          expires: now + duration,
        })
      }
    }

    await tx.done

    return result
  } finally {
    db.close()
  }
}
