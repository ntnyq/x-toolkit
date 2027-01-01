import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  toRaw,
  watch,
} from 'vue'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { getPostUrl } from '../utils/backup'
import {
  collect,
  createControls,
  identifyViewer,
  refreshSources,
} from '../utils/collect'
import { scheduleSourceExpiry } from '../utils/expiry'
import {
  commit,
  onLibraryChange,
  openLibrary,
  readFilteredRows,
  readRows,
  withAccountLock,
} from '../utils/repository'
import { useBookmarkBackup } from './useBookmarkBackup'
import { useBookmarkGroups } from './useBookmarkGroups'
import { useBookmarkQuery } from './useBookmarkQuery'
import type { Account, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkScope } from '~/schemas/bookmarks/scopes'
import type { DETAIL_ACTIONS } from '../constants'
import type { BookmarkDialogMode } from '../types'

/**
 * Coordinate account changes, collection and confirmed library transactions.
 * @returns State and operations for the library view.
 */
export function useBookmarkLibrary() {
  /**
   * Local accounts remain available without an active X session.
   */
  const accounts = shallowRef<Account[]>([])

  /**
   * Scan controls live only while the library is open.
   */
  const controls = ref<ReturnType<typeof createControls>>()

  /**
   * Avoid repeated launches during the login check.
   */
  const busy = shallowRef(false)

  /**
   * Consume a validated one-time author filter before any library messages run.
   */
  const initialFilter = /^#@(\w{1,30})(?::(\d{1,25}))?$/.exec(location.hash)

  if (initialFilter) {
    history.replaceState(null, '', location.pathname)
  }

  /**
   * Entry that opened the drawer for keyboard focus restoration.
   */
  const trigger = shallowRef<HTMLElement>()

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

  /**
   * Account awaiting confirmation after the dedicated home page check.
   */
  const detected = shallowRef<Awaited<ReturnType<typeof identifyViewer>>>()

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
    savedCounts,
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
  } = useBookmarkQuery({
    onError: showError,
    isCollecting: () => !!controls.value,
  })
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
   * Avoid any library access in private browsing.
   */
  const isPrivate = browser.extension.inIncognitoContext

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
      links.value = []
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
   * Load metadata and apply a command filter before the first results query.
   * @param id - Requested library account.
   * @param author - Optional author for the initial command handoff.
   */
  async function load(id = owner.value?.viewerId, author?: string) {
    if (isPrivate) {
      return
    }

    const db = await openLibrary()

    accounts.value = await db.getAll('accounts')
    // An author command for a missing account must not reveal another account’s library.
    const account =
      accounts.value.find(item => item.viewerId === id)
      ?? (author && id ? undefined : accounts.value[0])

    selectLibraryAccount(account)

    if (author && account) {
      search.value = `@${author}`
      filters.query = search.value
    }

    if (account) {
      await updateLinks(account.viewerId)
    }
  }

  /**
   * Foreground scans are driven by the page, never by a background timer.
   */
  async function start() {
    await runLibraryAction(async () => {
      const viewer = await identifyViewer()

      detected.value = viewer
      mode.value = 'collect'
    })
  }

  /**
   * Start a fresh source only after confirming the verified numeric owner.
   */
  function confirmScan() {
    const viewer = detected.value

    if (!viewer) {
      return
    }

    mode.value = undefined

    return runLibraryAction(async () => {
      controls.value = createControls()

      try {
        await collect(viewer, controls.value, selectLibraryAccount)
      } finally {
        controls.value = undefined
        await load(viewer.viewerId)
      }
    })
  }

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

    const chosen = single
      ? [single.id]
      : range === BOOKMARK_SCOPES.selected
        ? ids.value.filter(id => selected.value.has(id))
        : undefined

    if (
      !single
      && range === BOOKMARK_SCOPES.selected
      && chosen?.length !== selected.value.size
    ) {
      throw new Error('changed')
    }

    const rows =
      range === BOOKMARK_SCOPES.filtered
        ? await readFilteredRows(
            account,
            structuredClone(toRaw(filters)),
            search.value,
            savedCounts.value,
          )
        : await readRows(account, chosen)

    if (
      owner.value?.viewerId !== account.viewerId
      || owner.value.revision !== account.revision
      || (range === BOOKMARK_SCOPES.filtered && !rows.length)
    ) {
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

    await withAccountLock(account.viewerId, async () => {
      if (mode.value === 'restore' && restore.value) {
        await commit(restore.value.account, restore.value.rows)
      } else if (mode.value === 'remove') {
        await commit(
          account,
          [],
          target.value.map(row => row.id),
        )
      } else {
        await commit(account, changes.value.changed)
      }
    })
    selected.value = new Set()
    mode.value = undefined
    await load(account.viewerId)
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
   * Resume from the last acknowledged continuation.
   */
  function togglePause() {
    if (controls.value) {
      controls.value.paused = !controls.value.paused
      controls.value.idle = false
    }
  }

  /**
   * Reload the current account after a stale revision.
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

  /**
   * Keep transient dialogs out of later account operations.
   */
  watch(mode, value => {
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

  if (!isPrivate) {
    onScopeDispose(
      onLibraryChange(() => {
        load().catch(showError)
      }),
    )
  }

  onMounted(() => {
    document.title = `${i18n.t('bookmarks.title')} · ${i18n.t('extension.name')}`

    if (isPrivate) {
      return
    }

    runLibraryAction(async () => {
      await scheduleSourceExpiry()
      await load(initialFilter?.[2], initialFilter?.[1])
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
    load,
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
