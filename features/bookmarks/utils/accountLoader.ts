import { openLibrary } from './repository'
import type { Account } from '~/schemas/bookmarks/model'

/**
 * Keep a pending account selection across storage notifications.
 * @returns A loader that discards superseded account snapshots.
 */
export function createBookmarkAccountLoader() {
  let requestedViewerId: string | undefined
  let requestedAuthor: string | undefined
  let refreshVersion = 0
  let isDisposed = false

  /**
   * Invalidate older reads as soon as the user switches accounts.
   * @param id - Requested viewer, or the default account when omitted.
   * @param author - Optional initial author filter from a command.
   */
  function select(id?: string, author?: string) {
    refreshVersion++
    requestedViewerId = id
    requestedAuthor = author
  }

  /**
   * Apply only the most recent metadata snapshot.
   * @param apply - Synchronous publisher for the selected account and filters.
   * @returns Selected account when the request remains current.
   */
  async function load(
    apply: (accounts: Account[], account?: Account, author?: string) => void,
  ) {
    if (isDisposed) {
      return
    }

    const requestVersion = ++refreshVersion
    let accounts: Account[]

    try {
      const db = await openLibrary()

      if (requestVersion !== refreshVersion) {
        return
      }

      accounts = await db.getAll('accounts')
    } catch (error) {
      if (requestVersion !== refreshVersion) {
        return
      }

      throw error
    }

    if (requestVersion !== refreshVersion) {
      return
    }

    // Never route an author command to an unrelated library.
    const account =
      accounts.find(item => item.viewerId === requestedViewerId)
      ?? (requestedViewerId ? undefined : accounts[0])

    const author = requestedAuthor

    if (account) {
      requestedViewerId = account.viewerId
      requestedAuthor = undefined
    }

    apply(accounts, account, author)

    return account
  }

  return {
    dispose() {
      isDisposed = true
      refreshVersion++
    },
    hasSelection: () => !!requestedViewerId,
    select,
    load,
  }
}
