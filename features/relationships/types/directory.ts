import type {
  DIRECTORY_SORTS,
  DIRECTORY_VIEWS,
  LIST_FILTERS,
} from '../constants/directory'
import type { Member } from '../utils/following'
import type { FollowBackHistory, FollowingChange } from './following'

/**
 * Each list starts unfiltered, regardless of the previous route or viewer.
 */
export type ListFilter = (typeof LIST_FILTERS)[number]

/**
 * Account list or chronological event log.
 */
export type DirectoryView = (typeof DIRECTORY_VIEWS)[number]

/**
 * Sort keys supported by the current snapshot.
 */
export type DirectorySort = (typeof DIRECTORY_SORTS)[number]

/**
 * Stored exceptions can outlive their membership in Following.
 */
export interface DirectoryRow extends Omit<Member, 'status'> {
  /**
   * Current exception flag, independent of historical relationship status.
   */
  allowed: boolean
  /**
   * Detection or sync time in ISO 8601 format.
   */
  date: string
  /**
   * Present only for rows describing an observed transition.
   */
  event?: FollowingChange['kind']
  /**
   * Historical label only for the non-follower directory and its exports.
   */
  followBackHistory?: FollowBackHistory
  /**
   * Current relationship, omitted for historical events and former members.
   */
  status?: Member['status']
}
