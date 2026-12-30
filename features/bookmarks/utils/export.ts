import { browser } from '#imports'
import { DOWNLOAD_STATES } from '~/features/downloads/constants'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { buildBackup } from './backup'
import { commit, openLibrary, withAccountLock } from './repository'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'

/**
 * Record an export only after the browser reports completion for every volume.
 */
export async function exportBackup(
  account: Account,
  rows: StoredBookmark[],
  scope: Parameters<typeof buildBackup>[2],
) {
  return withAccountLock(account.viewerId, async () => {
    const db = await openLibrary()

    if (
      (await db.get('accounts', account.viewerId))?.revision
      !== account.revision
    ) {
      throw new Error('changed')
    }

    const parts = buildBackup(account, rows, scope)
    const stamp = new Date().toISOString().replaceAll(':', '-')

    for (const [i, part] of parts.entries()) {
      const url = URL.createObjectURL(part)

      try {
        const suffix = parts.length === 1 ? '' : `-${i + 1}-of-${parts.length}`
        const id = await browser.downloads.download({
          url,
          filename: `x-bookmarks-${account.handle}-${stamp}${suffix}.json`,
        })

        while (true) {
          const [item] = await browser.downloads.search({ id })

          if (item?.state === DOWNLOAD_STATES.complete) {
            break
          }

          if (item?.state !== DOWNLOAD_STATES.inProgress) {
            throw new Error('incomplete')
          }

          await new Promise(resolve => setTimeout(resolve, 500))
        }
      } finally {
        URL.revokeObjectURL(url)
      }
    }

    const at = Date.now()

    return commit({
      ...account,
      exported: { at, scope },
      backup: scope === BOOKMARK_SCOPES.all ? at : account.backup,
    })
  })
}
