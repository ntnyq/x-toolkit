import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { saveBlob } from '~/utils/download/saveBlob'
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
      const suffix = parts.length === 1 ? '' : `-${i + 1}-of-${parts.length}`

      await saveBlob(part, {
        filename: `x-bookmarks-${account.handle}-${stamp}${suffix}.json`,
      })
    }

    const at = Date.now()

    return commit({
      ...account,
      exported: { at, scope },
      backup: scope === BOOKMARK_SCOPES.all ? at : account.backup,
    })
  })
}
