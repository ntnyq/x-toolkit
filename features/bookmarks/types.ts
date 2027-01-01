import type { DownloadState } from '~/features/downloads'
import type { buildIndex, createFilters } from './utils/query'

/**
 * Queue associations survive library closure and never contain source URLs.
 */
export type Link = {
  filename: string
  id: number
  index: number
  key: string
  postId: string
  startedAt: number
  state: DownloadState
}

/**
 * A saved receipt plus transient queue information for open library pages.
 */
export type MediaLink = Link & {
  /**
   * The image task is waiting for access to pbs.twimg.com.
   */
  needsImagePermission?: boolean
}

/**
 * Filter and sort choices for the active account.
 */
export type BookmarkFilters = ReturnType<typeof createFilters>

/**
 * Searchable bookmark fields without the full saved post.
 */
export type BookmarkIndex = ReturnType<typeof buildIndex>

/**
 * Shared action panel mode.
 */
export type BookmarkDialogMode =
  | 'backup'
  | 'collect'
  | 'create'
  | 'deleteGroup'
  | 'filter'
  | 'join'
  | 'leave'
  | 'remove'
  | 'rename'
  | 'restore'
  | 'save'
