import type { DBSchema } from 'idb'
import type {
  BrowsingHistoryPreferences,
  DownloadLink,
  Visit,
} from '~/schemas/browsing-history/model'

/**
 * Keys include the viewer so a post can belong to multiple independent timelines.
 */
export interface HistoryDatabase extends DBSchema {
  /**
   * Consent and revision change atomically with destructive operations.
   */
  meta: { key: string; value: BrowsingHistoryPreferences }
  /**
   * Queue identities are detached when the last visit disappears.
   */
  downloadLinks: {
    indexes: { post: [string, string] }
    key: [string, number, number]
    value: DownloadLink
  }
  /**
   * Last centered daily key per source.
   */
  positions: {
    key: [string, string]
    value: {
      at: number
      key: [string, string, string]
      source: Visit['source']
    }
  }
  /**
   * One daily aggregate. The playback index omits unplayed posts.
   */
  visits: {
    key: [string, string, string]
    value: Visit
    indexes: {
      played: [string, number, string]
      post: [string, string]
      recent: [string, number, string]
    }
  }
}
