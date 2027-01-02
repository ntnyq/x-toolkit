import { onScopeDispose, shallowRef } from 'vue'
import { createBookmarkAccountLoader } from '../utils/accountLoader'
import { onLibraryChange } from '../utils/repository'
import type { Account } from '~/schemas/bookmarks/model'

/**
 * Bridge library snapshots to the active view.
 */
interface UseBookmarkAccountsOptions {
  /**
   * Disable storage access in private windows.
   */
  isPrivate: boolean
  /**
   * Publish account metadata and any one-time author filter.
   */
  publish: (account?: Account, author?: string) => void
  /**
   * Refresh downloads after selecting a library.
   */
  updateLinks: (id: string) => Promise<void>
  /**
   * Report current snapshot failures.
   */
  showError: (error: unknown) => void
}
/**
 * Establish command ownership synchronously before any startup work can receive notifications.
 * @param options - Library callbacks and privacy boundary.
 * @returns Account snapshots, selection and notification-safe reloads.
 */
export function useBookmarkAccounts(options: UseBookmarkAccountsOptions) {
  const { isPrivate, publish, updateLinks, showError } = options
  /**
   * Reject stale metadata when the selection changes or the library closes.
   */
  const accountLoader = createBookmarkAccountLoader()

  onScopeDispose(accountLoader.dispose)
  // Keep missing-account feedback independent of transient operation errors.
  const isAccountMissing = shallowRef(false)
  /**
   * Local accounts remain available without an active X session.
   */
  const accounts = shallowRef<Account[]>([])

  /**
   * Consume a validated one-time author filter before any library messages run.
   */
  const initialFilter = /^#@(\w{1,30})(?::(\d{1,25}))?$/.exec(location.hash)

  if (initialFilter) {
    // Establish the command target before subscribing to cross-tab notifications.
    accountLoader.select(initialFilter[2], initialFilter[1])
    history.replaceState(null, '', location.pathname)
  }

  /**
   * Load metadata and apply a command filter before the first results query.
   * @param id - Requested library account.
   */
  async function load(id?: string) {
    if (isPrivate) {
      return
    }

    if (id !== undefined) {
      accountLoader.select(id)
    }

    const account = await accountLoader.load(
      (snapshot, selected, requestedAuthor) => {
        accounts.value = snapshot
        publish(selected, requestedAuthor)
        isAccountMissing.value = !selected && accountLoader.hasSelection()
      },
    )

    if (account) {
      await updateLinks(account.viewerId)
    }
  }

  if (!isPrivate) {
    onScopeDispose(
      onLibraryChange(() => {
        load().catch(showError)
      }),
    )
  }

  const selectAccount = accountLoader.select

  return {
    accounts,
    isAccountMissing,
    selectAccount,
    load,
  }
}
