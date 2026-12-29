import { openDB } from 'idb'
import type { IDBPDatabase } from 'idb'
import type { VisitRange } from '~/schemas/browsing-history/model'
import type { HistoryDatabase } from '../types'

/**
 * One connection per background lifetime.
 */
let connection: Promise<IDBPDatabase<HistoryDatabase>> | undefined

/**
 * Opens only extension-owned storage and retries after a failed open.
 *
 * @returns A shared connection to the local history database.
 */
export function openHistory() {
  connection ??= openDB<HistoryDatabase>('x-toolkit-browsing-history', 1, {
    upgrade(db) {
      const visits = db.createObjectStore('visits', {
        keyPath: ['viewerId', 'day', 'postId'],
      })

      visits.createIndex('post', ['viewerId', 'postId'])
      visits.createIndex('recent', ['viewerId', 'last', 'postId'])
      visits.createIndex('played', ['viewerId', 'played', 'postId'])
      db.createObjectStore('meta', { keyPath: 'viewerId' })
      db.createObjectStore('positions')
      db.createObjectStore('downloadLinks', {
        keyPath: ['viewerId', 'queueId', 'startedAt'],
      }).createIndex('post', ['viewerId', 'postId'])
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
 * Restricts a compound key scan to one viewer and optional calendar bounds.
 *
 * @param viewerId - Account prefix of all matching keys.
 * @param range - Inclusive local dates, defaulting to the entire account.
 * @returns A key range ordered by account and calendar day.
 */
export function getRange(viewerId: string, range: VisitRange = {}) {
  return IDBKeyRange.bound(range.from ? [viewerId, range.from] : [viewerId], [
    viewerId,
    range.to ?? '\u{FFFF}',
    '\u{FFFF}',
  ])
}
