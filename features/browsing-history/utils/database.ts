import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import type {
  BrowsingHistoryPreferences,
  DownloadLink,
  Visit,
  VisitRange,
} from '~/schemas/browsing-history/model'

/**
 * Keys include the viewer so a post can belong to multiple independent timelines.
 */
export interface HistoryDatabase extends DBSchema {
  /**
   * One daily aggregate. The playback index omits unplayed posts.
   */
  visits: {
    key: [string, string, string]
    value: Visit
    indexes: {
      recent: [string, number, string]
      played: [string, number, string]
      post: [string, string]
    }
  }
  /**
   * Last centered daily key per source.
   */
  positions: {
    key: [string, string]
    value: {
      key: [string, string, string]
      source: Visit['source']
      at: number
    }
  }
  /**
   * Consent and revision change atomically with destructive operations.
   */
  meta: { key: string; value: BrowsingHistoryPreferences }
  /**
   * Queue identities are detached when the last visit disappears.
   */
  downloadLinks: {
    key: [string, number, number]
    value: DownloadLink
    indexes: { post: [string, string] }
  }
}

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
