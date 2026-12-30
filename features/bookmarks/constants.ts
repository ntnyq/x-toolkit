import { MEDIA_KINDS } from '~/constants/media'

/**
 * Use an unlisted page because WXT reserves bookmarks.html for Chrome's bookmark manager.
 */
export const BOOKMARK_LIBRARY_PATH = '/bookmark-library.html'

/**
 * A random fragment binds the dedicated document to one user action.
 */
export const BOOKMARK_FRAGMENT = '#xtk-bookmarks-'

/**
 * X redirects the old bookmark URL to History on newer accounts, dropping the fragment.
 */
export const BOOKMARK_PATHS = [
  '/i/history',
  '/i/bookmarks',
  '/i/bookmarks/all',
] as const

/**
 * One deadline covers all accounts in the shared bookmark database.
 */
export const SOURCE_EXPIRY_ALARM = 'expire-bookmark-sources'

/**
 * Filters listed both in navigation and in the narrow-screen drawer.
 */
export const STATES = [
  'all',
  'ungrouped',
  'new',
  'summary',
  'none',
  'refresh',
  'partial',
  'saved',
] as const

/**
 * Keep all media type filters on the same OR dimension.
 */
export const KINDS = [
  'text',
  'link',
  MEDIA_KINDS.photo,
  MEDIA_KINDS.video,
  MEDIA_KINDS.animatedGif,
  MEDIA_KINDS.replay,
] as const
