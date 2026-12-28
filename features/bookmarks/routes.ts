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
 * Exclude Likes, bookmark folders and other History tabs.
 * @param path - Current pathname without the run fragment.
 * @returns Whether the route can show the full bookmark list.
 */
export function isBookmarkPath(path: string) {
  return BOOKMARK_PATHS.some(value => path === value || path === `${value}/`)
}

/**
 * Use only an allowlisted destination advertised by X's own sidebar.
 * @returns The native bookmark path, defaulting to History on compact layouts.
 */
export function getBookmarkPath() {
  return (
    BOOKMARK_PATHS.find(path =>
      document.querySelector(`header nav a[href="${path}"]`),
    ) ?? '/i/history'
  )
}
