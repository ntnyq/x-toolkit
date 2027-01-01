import { computed, ref, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { parseBackup, planRestore } from '../utils/backup'
import { createAccount, openLibrary, readRows } from '../utils/repository'
import type { Ref } from 'vue'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkDialogMode } from '../types'

/**
 * Inputs shared with the library controller.
 */
interface UseBookmarkBackupOptions {
  /**
   * Revision being edited.
   */
  preview: Ref<Account | undefined>
  /**
   * Rows selected for the operation.
   */
  target: Ref<StoredBookmark[]>
  /**
   * Open dialog.
   */
  mode: Ref<BookmarkDialogMode | undefined>
  /**
   * Failure displayed inside the dialog.
   */
  requestError: Ref<string>
}

/**
 * Validate backup volumes before staging a restore.
 * @param options - Shared reactive library state.
 * @returns State and operations for the library view.
 */
export function useBookmarkBackup(options: UseBookmarkBackupOptions) {
  const { preview, target, mode, requestError } = options
  /**
   * Keep the selected filenames visible when backup validation fails.
   */
  const backupFileName = shallowRef('')

  /**
   * All volumes must pass validation before a preview appears.
   */
  const backup = shallowRef<Awaited<ReturnType<typeof parseBackup>>>()

  /**
   * Explicit per-post choice for competing full texts.
   */
  const replace = ref(new Set<string>())

  /**
   * Restore uses the previewed local revision, never the current X login.
   */
  const restore = computed(() =>
    backup.value && preview.value
      ? planRestore(preview.value, target.value, backup.value, replace.value)
      : undefined,
  )

  /**
   * Load all local records for the backup owner before offering a switch and merge.
   *
   * @param files - Backup volumes in selection order.
   */
  async function inspectBackupFiles(files: File[]) {
    backupFileName.value = files.map(file => file.name).join(', ')

    try {
      const data = await parseBackup(files)
      const account =
        (await (await openLibrary()).get('accounts', data.viewer.viewerId))
        ?? createAccount(data.viewer)

      target.value = await readRows(account)
      preview.value = account
      backup.value = data
      replace.value = new Set()
      mode.value = 'restore'
    } catch (error_) {
      requestError.value = i18n.t('bookmarks.invalid', [
        error_ instanceof Error && error_.message.startsWith('#')
          ? error_.message
          : '—',
      ])
    }
  }

  /**
   * Opt in to replacing a specific conflicting full text.
   */
  function toggleReplacement(id: string) {
    if (replace.value.has(id)) {
      replace.value.delete(id)
    } else {
      replace.value.add(id)
    }
  }

  return {
    backupFileName,
    backup,
    replace,
    restore,
    inspectBackupFiles,
    toggleReplacement,
  }
}
