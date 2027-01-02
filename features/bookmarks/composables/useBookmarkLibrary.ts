import { computed, onMounted, shallowRef } from 'vue'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { getPostUrl } from '../utils/backup'
import { refreshSources } from '../utils/collect'
import { scheduleSourceExpiry } from '../utils/expiry'
import { useBookmarkAccounts } from './useBookmarkAccounts'
import { useBookmarkBatch } from './useBookmarkBatch'
import { useBookmarkCollection } from './useBookmarkCollection'
import { useBookmarkQuery } from './useBookmarkQuery'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkScope } from '~/schemas/bookmarks/scopes'
import type { DETAIL_ACTIONS } from '../constants'

/**
 * Coordinate account changes, collection and confirmed library transactions.
 * @returns State and operations for the library view.
 */
export function useBookmarkLibrary() {
  /**
   * Avoid repeated launches during the login check.
   */
  const busy = shallowRef(false)

  /**
   * Entry that opened the drawer for keyboard focus restoration.
   */
  const trigger = shallowRef<HTMLElement>()

  const isPrivate = browser.extension.inIncognitoContext
  const { accounts, isAccountMissing, selectAccount, load } =
    useBookmarkAccounts({
      isPrivate,
      showError,
      publish: publishAccount,
      updateLinks: refreshLinks,
    })

  const query = useBookmarkQuery({
    onError: showError,
    isCollecting,
  })
  const {
    owner,
    filters,
    search,
    ids,
    isQueryReady,
    counts,
    page,
    rows,
    detail,
    links,
    updateLinks,
    activeLabels,
    filterBy,
    setDateRange,
    reset,
    setState,
    toggleFilter,
    selected,
    pageChecked,
    select,
    selectAll,
    clearSelection,
  } = query
  const {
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
  } = useBookmarkBatch({ query, load })
  const { controls, detected, start, confirmScan, togglePause } =
    useBookmarkCollection({
      mode,
      runLibraryAction,
      select: selectAccount,
      selectLibraryAccount,
      load,
    })

  /**
   * @returns Whether an active collection owns query error reporting.
   */
  function isCollecting(): boolean {
    return !!controls.value
  }

  /**
   * Defer link access until the query composable has initialized.
   * @param id - Selected library account ID.
   * @returns Link refresh operation.
   */
  function refreshLinks(id: string) {
    return updateLinks(id)
  }

  /**
   * Apply the initial author filter to the selected account.
   * @param account - Loaded account, if available.
   * @param author - Author handle supplied by the page link.
   */
  function publishAccount(account?: Account, author?: string) {
    selectLibraryAccount(account)

    if (author && account) {
      search.value = `@${author}`
      filters.query = search.value
    }
  }

  /**
   * Hide the interrupted fallback while a live scan owns the page.
   */
  const last = computed(() => {
    const run = owner.value?.runs[0]

    return !controls.value || controls.value.runId === run?.id ? run : undefined
  })

  /**
   * Distinguish an idle timeout from an inactive tab.
   */
  const scanLabel = computed(() =>
    controls.value?.idle
      ? i18n.t('bookmarks.idle')
      : controls.value?.waiting || controls.value?.paused
        ? i18n.t('archive.scanPaused')
        : i18n.t('archive.scanning'),
  )

  /**
   * Present typed failure codes without exposing raw browser or database errors.
   */
  function showError(reason: unknown) {
    const code = reason instanceof Error ? reason.message : ''

    const key = (
      [
        'busy',
        'changed',
        'login',
        'mismatch',
        'failed',
        'storage',
        'interrupted',
        'invalidGroup',
      ] as const
    ).find(item => item === code)

    requestError.value = key
      ? i18n.t(`bookmarks.${key}`)
      : i18n.t('errors.actionFailed')
  }

  /**
   * Guard shared actions and refresh stale accounts before another preview.
   */
  async function runLibraryAction(action: () => Promise<unknown>) {
    if (busy.value) {
      return
    }

    busy.value = true
    requestError.value = ''

    try {
      await action()
    } catch (error_) {
      showError(error_)
    } finally {
      busy.value = false
    }
  }

  /**
   * Set the account and clear stale results without changing online identity.
   */
  function selectLibraryAccount(account?: Account) {
    if (owner.value?.viewerId !== account?.viewerId) {
      // Discard snapshots still shown in a drawer or dialog after a remote clear.
      if (owner.value) {
        mode.value = undefined
        detail.value = undefined
        trigger.value = undefined
        requestError.value = ''
      }

      reset()
      selected.value = new Set()
      rows.value = []
      ids.value = []

      counts.value = new Map()
    } else if (account && owner.value?.revision !== account.revision) {
      // A group removed in another tab must not leave an invisible filter behind.
      const groups = filters.groups.filter(id =>
        account.groups.some(g => g.id === id),
      )

      if (groups.length !== filters.groups.length) {
        filters.groups = groups
      }

      // Never confirm a renamed group or a changed batch using the old preview.
      if (
        preview.value?.viewerId === account.viewerId
        && preview.value.revision !== account.revision
        && mode.value
        && mode.value !== 'save'
      ) {
        mode.value = undefined
        toast.info(i18n.t('bookmarks.changed'))
      }
    }

    owner.value = account
  }

  /**
   * Copy only the canonical link for the visible snapshot.
   */
  async function copyPost() {
    if (!detail.value) {
      return
    }

    await navigator.clipboard.writeText(getPostUrl(detail.value))
    toast.success(i18n.t('browsingHistory.copied'))
  }

  /**
   * Revalidate a stale source and return to the updated list.
   */
  async function refreshPost() {
    if (!owner.value || !detail.value) {
      return
    }

    owner.value = await refreshSources(owner.value, detail.value)
    detail.value = undefined
  }

  /**
   * Report toolbar failures without blocking a newer account selection.
   * @param id - Explicit account, or the most recent selection on refresh.
   * @returns Completion after displaying any current error.
   */
  function loadFromToolbar(id?: string) {
    requestError.value = ''

    return load(id).catch(showError)
  }

  /**
   * @returns Completion of the guarded reload after a stale revision.
   */
  function reload() {
    return runLibraryAction(() => load())
  }

  /**
   * Remember the focused row before opening the drawer.
   */
  function openDetail(event: MouseEvent, row: StoredBookmark) {
    if (event.currentTarget instanceof HTMLElement) {
      trigger.value = event.currentTarget
    }

    detail.value = row
  }

  /**
   * Release the displayed snapshot on drawer dismissal.
   */
  function closeDetail(open: boolean) {
    if (!open) {
      detail.value = undefined
    }
  }

  /**
   * Keep the current revision until its write completes.
   */
  function closeDialog(open: boolean) {
    if (!open && !busy.value) {
      mode.value = undefined
    }
  }

  /**
   * Confirm the scope for a single post or selected posts.
   */
  function openAction(
    action: (typeof DETAIL_ACTIONS)[number],
    row?: StoredBookmark,
  ) {
    return runLibraryAction(() =>
      prepare(action, BOOKMARK_SCOPES.selected, row),
    )
  }

  /**
   * Preview the entire account or the current search results.
   */
  function openSave(
    range: Exclude<BookmarkScope, typeof BOOKMARK_SCOPES.selected>,
  ) {
    return runLibraryAction(() => prepare('save', range))
  }

  /**
   * Read selected backup volumes under the dialog busy guard.
   *
   * @param files - Selected JSON volumes.
   * @returns Completion of the guarded import.
   */
  function handleFile(files: File[]) {
    return runLibraryAction(() => inspectBackupFiles(files))
  }

  onMounted(() => {
    document.title = `${i18n.t('bookmarks.title')} · ${i18n.t('extension.name')}`

    if (isPrivate) {
      return
    }

    runLibraryAction(async () => {
      await scheduleSourceExpiry()
      await load()
    })
  })

  return {
    owner,
    filters,
    search,
    ids,
    isQueryReady,
    counts,
    page,
    rows,
    detail,
    links,
    activeLabels,
    filterBy,
    setDateRange,
    reset,
    setState,
    toggleFilter,
    selected,
    pageChecked,
    select,
    selectAll,
    clearSelection,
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
    toggleReplacement,
    accounts,
    isAccountMissing,
    controls,
    busy,
    trigger,
    mode,
    target,
    preview,
    scope,
    requestError,
    detected,
    last,
    scanLabel,
    isPrivate,
    runLibraryAction,
    load: loadFromToolbar,
    start,
    confirmScan,
    applyLibraryChanges,
    copyPost,
    refreshPost,
    togglePause,
    reload,
    openDetail,
    closeDetail,
    closeDialog,
    openAction,
    openSave,
    handleFile,
  }
}
