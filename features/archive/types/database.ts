import type { DBSchema, IDBPDatabase } from 'idb'
import type {
  Media,
  SavedFile,
  StoredPost,
  Task,
} from '~/schemas/archive/model'

/**
 * IndexedDB stores and lookup indexes used by the archive manager.
 */
export interface Database extends DBSchema {
  /**
   * Saved file metadata shared across tasks by output identity.
   */
  files: { key: string; value: SavedFile }
  /**
   * Media keyed by task and sort order with queue and file lookups.
   */
  media: {
    key: [string, string]
    value: Media
    indexes: {
      both: [string, string, string]
      file: string
      format: [string, string]
      status: [string, string]
      submission: string
    }
  }
  /**
   * Posts keyed by task and post ID with a separate index for eligible posts.
   */
  posts: {
    indexes: { selected: [string, string]; time: [string, string] }
    key: [string, string]
    value: StoredPost & { selectedSort?: string }
  }
  /**
   * Task snapshots indexed by update time and account ID.
   */
  tasks: {
    indexes: { account: string; updated: number }
    key: string
    value: Task
  }
}

/**
 * Typed connection shared by archive reads and transactions.
 */
export type ArchiveDB = IDBPDatabase<Database>
