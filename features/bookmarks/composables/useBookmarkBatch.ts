import { shallowRef, watch } from 'vue'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { commitBookmarkBatch, readBatchPreview } from '../utils/batch'
import { useBookmarkBackup } from './useBookmarkBackup'
import { useBookmarkGroups } from './useBookmarkGroups'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkScope } from '~/schemas/bookmarks/scopes'
import type { BookmarkDialogMode } from '../types'
import type { useBookmarkQuery } from './useBookmarkQuery'

/**
 * Query snapshot and revision-aware reload callback.
 */
interface UseBookmarkBatchOptions {
  /**
   * Live selection, filter and receipt state.
   */
  query: ReturnType<typeof useBookmarkQuery>
  /**
   * Refresh the committed account revision.
   */
  load: (id?: string) => Promise<void>
}

/**
 * Keep dialog snapshots and confirmed writes in the same account revision.
 * @param options - Shared library state.
 * @returns Batch controls and dialog bindings.
 */
export function useBookmarkBatch(options: UseBookmarkBatchOptions) {
  const { query, load } = options
  const {
    owner,
    filters,
    ids,
    selected,
    search,
    savedCounts,
    detail,
    setSavePreview,
  } = query
  /**
   * Shared action panel mode.
   */
  const mode = shallowRef<BookmarkDialogMode>()
  /**
   * Snapshot of the rows chosen for a pending operation.
   */
  const target = shallowRef<StoredBookmark[]>([])

  /**
   * The account revision shown in the current dialog.
   */
  const preview = shallowRef<Account>()

  /**
   * Full backups include unused groups.
   */
  const scope = shallowRef<BookmarkScope>(BOOKMARK_SCOPES.selected)

  /**
   * User feedback persists while an action dialog is open.
   */
  const requestError = shallowRef('')

  const {
    groupIds,
    groupName,
    editing,
    changes,
    saveName,
    deleteGroup,
    editGroup,
    toggleGroup,
  } = useBookmarkGroups({
    owner,
    filters,
    mode,
    target,
    preview,
  })
  const {
    backupFileName,
    backup,
    replace,
    restore,
    inspectBackupFiles,
    toggleReplacement,
  } = useBookmarkBackup({ preview, target, mode, requestError })

  /**
   * Freeze the account and target rows before opening a batch operation.
   * @param action - Operation requested by the current dialog.
   * @param range - All rows, the current query, or the explicit selection.
   * @param single - Single row opened from its detail drawer.
   */
  async function prepare(
    action: 'save' | 'join' | 'leave' | 'remove',
    range: BookmarkScope = BOOKMARK_SCOPES.selected,
    single?: StoredBookmark,
  ) {
    const account = owner.value

    if (!account) {
      return
    }

    const rows = await readBatchPreview(account, {
      range,
      single,
      ids: ids.value,
      selected: selected.value,
      filters,
      search: search.value,
      savedCounts: savedCounts.value,
    })

    if (action === 'save') {
      try {
        await setSavePreview(account.viewerId)
      } catch (error) {
        await setSavePreview()

        throw error
      }
    }

    if (
      owner.value?.viewerId !== account.viewerId
      || owner.value.revision !== account.revision
      || (range === BOOKMARK_SCOPES.filtered && !rows.length)
    ) {
      if (action === 'save') {
        await setSavePreview()
      }

      throw new Error('changed')
    }

    target.value = rows
    preview.value = account
    scope.value = range
    groupIds.value = []
    groupName.value = ''
    detail.value = undefined
    mode.value = action
  }

  /**
   * Confirm membership, removal or the staged restore as one revision-checked transaction.
   */
  async function applyLibraryChanges() {
    const account = preview.value

    if (!account) {
      return
    }

    if (mode.value === 'restore' && restore.value) {
      await commitBookmarkBatch(restore.value.account, restore.value.rows)
    } else if (mode.value === 'remove') {
      await commitBookmarkBatch(
        account,
        [],
        target.value.map(row => row.id),
      )
    } else if (mode.value === 'join' || mode.value === 'leave') {
      await commitBookmarkBatch(account, changes.value.changed)
    } else {
      return
    }

    selected.value = new Set()
    mode.value = undefined
    await load(account.viewerId)
  }

  /**
   * Keep transient dialogs out of later account operations.
   */
  watch(mode, (value, previous) => {
    if (previous === 'save' && value !== 'save') {
      setSavePreview()
    }

    requestError.value = ''

    if (!value) {
      backupFileName.value = ''
      preview.value = undefined
      target.value = []
      backup.value = undefined
      editing.value = undefined
      groupName.value = ''
    }
  })

  return {
    mode,
    target,
    preview,
    scope,
    requestError,
    prepare,
    applyLibraryChanges,
    groupIds,
    groupName,
    editing,
    changes,
    saveName,
    deleteGroup,
    editGroup,
    toggleGroup,
    backupFileName,
    backup,
    replace,
    restore,
    inspectBackupFiles,
    toggleReplacement,
  }
}
