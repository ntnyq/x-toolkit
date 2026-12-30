<script lang="ts" setup>
import {
  Bookmark,
  Film,
  Folder,
  ImageIcon,
  Plus,
  Radio,
  Search,
  SlidersHorizontal,
  Video,
} from '@lucide/vue'
import * as v from 'valibot'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import { browser } from '#imports'
import DateRangePicker from '~/components/shared/DateRangePicker.vue'
import JsonFilePicker from '~/components/shared/JsonFilePicker.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Input } from '~/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '~/components/ui/input-group'
import { Label } from '~/components/ui/label'
import {
  Pagination,
  PaginationNext,
  PaginationPrevious,
} from '~/components/ui/pagination'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '~/components/ui/sheet'
import { Toaster } from '~/components/ui/sonner'
import { useTheme } from '~/composables/useTheme'
import {
  Choice,
  collect,
  commit,
  createAccount,
  createControls,
  createFilters,
  getPostUrl,
  identifyViewer,
  KINDS,
  normalize,
  onLibraryChange,
  openLibrary,
  parseBackup,
  planGroups,
  planRestore,
  queryLibrary,
  readFilteredRows,
  readLinks,
  readRows,
  refreshSources,
  SavePanel,
  scheduleSourceExpiry,
  STATES,
  withAccountLock,
} from '~/features/bookmarks'
import { DOWNLOAD_STATE_LABELS } from '~/features/downloads'
import {
  ACTIVE_DOWNLOAD_STATES,
  DOWNLOAD_STATES,
} from '~/features/downloads/constants'
import { GroupNameSchema } from '~/schemas/bookmarks/model'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { activeLocale } from '~/utils/language'
import type { MediaLink } from '~/features/bookmarks'
import type { Account, Group, StoredBookmark } from '~/schemas/bookmarks/model'
import type { BookmarkScope } from '~/schemas/bookmarks/scopes'

/**
 * Apply theme tokens to the page and its overlays.
 */
const { themeStyle } = useTheme()

/**
 * Local accounts remain available without an active X session.
 */
const accounts = shallowRef<Account[]>([])

/**
 * Account chosen by numeric ID, independent of handle changes.
 */
const owner = shallowRef<Account>()

/**
 * Scan controls live only while the library is open.
 */
const controls = ref<ReturnType<typeof createControls>>()

/**
 * Avoid repeated launches during the login check.
 */
const busy = shallowRef(false)

/**
 * Keep the selected filenames visible when backup validation fails.
 */
const backupFileName = shallowRef('')

/**
 * Query inputs reset selection whenever the scope changes.
 */
const filters = reactive(createFilters())

/**
 * Separate raw input from the debounced search.
 */
const search = shallowRef('')

/**
 * Consume a validated one-time author filter before any library messages run.
 */
const initialFilter = /^#@(\w{1,30})(?::(\d{1,25}))?$/.exec(location.hash)

if (initialFilter) {
  history.replaceState(null, '', location.pathname)
}

/**
 * Matching IDs preserve the selected sort order across pages.
 */
const ids = shallowRef<string[]>([])

/**
 * Only show the filtered export count after the current lookup succeeds.
 */
const isQueryReady = shallowRef(false)

/**
 * Membership counts for sidebar navigation.
 */
const counts = shallowRef(new Map<string, number>())

/**
 * Display at most fifty full snapshots at once.
 */
const page = shallowRef(0)

/**
 * Current page snapshots.
 */
const rows = shallowRef<StoredBookmark[]>([])

/**
 * Queue state is separate from the portable snapshot.
 */
const links = shallowRef<MediaLink[]>([])

/**
 * Selection is always an explicit frozen set of IDs.
 */
const selected = shallowRef(new Set<string>())

/**
 * Only one detail drawer or action dialog is open at once.
 */
const detail = shallowRef<StoredBookmark>()

/**
 * Entry that opened the drawer for keyboard focus restoration.
 */
const trigger = shallowRef<HTMLElement>()

/**
 * Shared action panel mode.
 */
const mode = shallowRef<
  | 'collect'
  | 'deleteGroup'
  | 'filter'
  | 'backup'
  | 'restore'
  | 'join'
  | 'leave'
  | 'save'
  | 'create'
  | 'rename'
  | 'remove'
>()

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
 * IDs selected for a membership edit.
 */
const groupIds = ref<string[]>([])

/**
 * Search existing names or create a new group.
 */
const groupName = shallowRef('')

/**
 * Group currently being renamed.
 */
const editing = shallowRef<Group>()

/**
 * All volumes must pass validation before a preview appears.
 */
const backup = shallowRef<Awaited<ReturnType<typeof parseBackup>>>()

/**
 * Explicit per-post choice for competing full texts.
 */
const replace = ref(new Set<string>())

/**
 * User feedback persists while an action dialog is open.
 */
const requestError = shallowRef('')

/**
 * Account awaiting confirmation after the dedicated home page check.
 */
const detected = shallowRef<Awaited<ReturnType<typeof identifyViewer>>>()

/**
 * Count each attachment once across output formats for both filtering and export.
 */
const savedCounts = computed(() => {
  const saved = new Map<string, Set<number>>()

  for (const link of links.value) {
    if (link.state !== DOWNLOAD_STATES.complete) {
      continue
    }

    const indices = saved.get(link.postId) ?? new Set<number>()

    indices.add(link.index)
    saved.set(link.postId, indices)
  }

  return new Map([...saved].map(([id, set]) => [id, set.size]))
})

/**
 * Hide the interrupted fallback while a live scan owns the page.
 */
const last = computed(() => {
  const run = owner.value?.runs[0]

  return !controls.value || controls.value.runId === run?.id ? run : undefined
})

/**
 * Current-page check state never implies a cross-page selection.
 */
const pageChecked = computed(
  () =>
    !!rows.value.length && rows.value.every(row => selected.value.has(row.id)),
)

/**
 * Preview includes whole-row exclusions at the twelve-group limit.
 */
const changes = computed(() =>
  planGroups(target.value, groupIds.value, mode.value === 'leave'),
)

/**
 * Restore uses the previewed local revision, never the current X login.
 */
const restore = computed(() =>
  backup.value && preview.value
    ? planRestore(preview.value, target.value, backup.value, replace.value)
    : undefined,
)

/**
 * Localized labels for active constraints.
 */
const activeLabels = computed(() =>
  [
    ...(owner.value?.groups ?? [])
      .filter(g => filters.groups.includes(g.id))
      .map(g => g.name),
    ...KINDS.filter(k => filters.kinds.includes(k)).map(k =>
      k === 'text' || k === 'link'
        ? i18n.t(`bookmarks.${k}`)
        : i18n.t(`archive.${k}`),
    ),
    ...STATES.filter(s => s === filters.state).map(s =>
      i18n.t(`bookmarks.${s}`),
    ),
    filters.from,
    filters.to,
  ].filter(Boolean),
)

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
 * Shared batch controls.
 */
const BATCH_ACTIONS = ['join', 'leave', 'save'] as const

/**
 * The detail drawer also permits local removal.
 */
const DETAIL_ACTIONS = [...BATCH_ACTIONS, 'remove'] as const

/**
 * Icons paired with the localized labels in each bookmark row.
 */
const mediaIcons = {
  photo: ImageIcon,
  video: Video,
  animated_gif: Film,
  replay: Radio,
}

/**
 * Avoid any library access in private browsing.
 */
const isPrivate = browser.extension.inIncognitoContext

/**
 * Refresh download outcomes only while this page owns active tasks.
 */
let timer: ReturnType<typeof setInterval> | undefined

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
async function perform(action: () => Promise<unknown>) {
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
function choose(account?: Account) {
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

  choose(account)

  if (author && account) {
    search.value = `@${author}`
    filters.query = search.value
  }

  if (account) {
    await updateLinks(account.viewerId)
  }
}

/**
 * Update only when output state changes, not on every byte-progress event.
 */
async function updateLinks(viewer: string) {
  const next = await readLinks(viewer)

  if (
    owner.value?.viewerId === viewer
    && JSON.stringify(next) !== JSON.stringify(links.value)
  ) {
    links.value = next
  }
}

/**
 * Foreground scans are driven by the page, never by a background timer.
 */
async function start() {
  await perform(async () => {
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

  return perform(async () => {
    controls.value = createControls()

    try {
      await collect(viewer, controls.value, choose)
    } finally {
      controls.value = undefined
      await load(viewer.viewerId)
    }
  })
}

/**
 * Set a sidebar dimension without resetting active date and text constraints.
 */
function filterBy(state: string, group?: string) {
  filters.state = state
  filters.groups = group ? [group] : []
}

/**
 * Replace both local calendar bounds without changing other filters.
 * @param from - Inclusive start date or an empty string.
 * @param to - Inclusive end date or an empty string.
 */
function setDateRange(from: string, to: string) {
  filters.from = from
  filters.to = to
}

/**
 * Restore the unfiltered collection in first-seen order.
 */
function reset() {
  search.value = ''
  Object.assign(filters, createFilters())
}

/**
 * Add or remove only the IDs currently offered by the caller.
 */
function select(items: StoredBookmark[], checked: boolean) {
  const next = new Set(selected.value)

  for (const item of items) {
    if (checked) {
      next.add(item.id)
    } else {
      next.delete(item.id)
    }
  }

  selected.value = next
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
 * Group names are unique within the previewed account after NFKC folding.
 */
async function saveName() {
  const account = preview.value

  if (
    !account
    || !mode.value
    || !['create', 'rename', 'join'].includes(mode.value)
  ) {
    return
  }

  const parsed = v.safeParse(GroupNameSchema, groupName.value)
  const id = editing.value?.id

  if (
    !parsed.success
    || account.groups.some(
      g => g.id !== id && normalize(g.name) === normalize(parsed.output),
    )
  ) {
    throw new Error('invalidGroup')
  }

  const group = {
    id: id ?? crypto.randomUUID(),
    name: parsed.output,
    createdAt: editing.value?.createdAt ?? Date.now(),
  }
  const groups = id
    ? account.groups.map(g => (g.id === id ? group : g))
    : [...account.groups, group]

  preview.value = await withAccountLock(account.viewerId, () =>
    commit({ ...account, groups }),
  )
  owner.value = preview.value

  if (mode.value === 'join') {
    groupIds.value.push(group.id)
    groupName.value = ''
  } else {
    mode.value = undefined
  }
}

/**
 * Removing a group preserves all posts and unrelated memberships.
 */
async function deleteGroup() {
  const group = editing.value
  const account = preview.value

  if (!account || !group || mode.value !== 'deleteGroup') {
    return
  }

  await withAccountLock(account.viewerId, async () => {
    const plan = planGroups(await readRows(account), [group.id], true)

    owner.value = await commit(
      { ...account, groups: account.groups.filter(g => g.id !== group.id) },
      plan.changed,
    )
  })
  filters.groups = filters.groups.filter(id => id !== group.id)
  mode.value = undefined
}

/**
 * Load all local records for the backup owner before offering a switch and merge.
 *
 * @param files - Backup volumes in selection order.
 */
async function inspect(files: File[]) {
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
 * Confirm membership, removal or the staged restore as one revision-checked transaction.
 */
async function apply() {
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
 * Keep the year for older posts and the full timestamp in the tooltip.
 * @param time - Publication date from the captured post.
 * @returns Localized short date and time or a placeholder for missing metadata.
 */
function formatPublishedTime(time?: string) {
  if (!time) {
    return '—'
  }

  const date = new Date(time)

  return date.toLocaleString(activeLocale.value, {
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * Match local calendar display to the date input semantics.
 */
function format(time?: number | string) {
  return time ? new Date(time).toLocaleString() : '—'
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
  return perform(() => load())
}

/**
 * Start a new group or edit an existing local group.
 */
function editGroup(group?: Group) {
  editing.value = group
  groupName.value = group?.name ?? ''
  preview.value = owner.value
  mode.value = group ? 'rename' : 'create'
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
 * Translate the all-states menu entry to an unrestricted query.
 */
function setState(state: string) {
  filters.state = state === 'all' ? '' : state
}

/**
 * Toggle one filter without modifying other dimensions.
 */
function toggleFilter(key: 'groups' | 'kinds', value: string) {
  filters[key] = toggleValue(filters[key], value)
}

/**
 * Return a new array to keep the snapshot independent of reactive collections.
 */
function toggleValue(items: string[], value: string) {
  return items.includes(value)
    ? items.filter(i => i !== value)
    : [...items, value]
}

/**
 * Select groups for the membership preview.
 */
function toggleGroup(id: string) {
  groupIds.value = toggleValue(groupIds.value, id)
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

/**
 * Show one count per distinct output type.
 */
function getKinds(row: StoredBookmark) {
  return [...new Set(row.media.map(item => item.kind))]
}

/**
 * Capture the exact matching IDs at click time.
 */
function selectAll() {
  selected.value = new Set(ids.value)
}

/**
 * Leave the current filters unchanged when cancelling selection.
 */
function clearSelection() {
  selected.value = new Set()
}

/**
 * Confirm the scope for a single post or selected posts.
 */
function openAction(
  action: (typeof DETAIL_ACTIONS)[number],
  row?: StoredBookmark,
) {
  return perform(() => prepare(action, BOOKMARK_SCOPES.selected, row))
}

/**
 * Preview the entire account or the current search results.
 */
function openSave(
  range: Exclude<BookmarkScope, typeof BOOKMARK_SCOPES.selected>,
) {
  return perform(() => prepare('save', range))
}

/**
 * Read selected backup volumes under the dialog busy guard.
 *
 * @param files - Selected JSON volumes.
 * @returns Completion of the guarded import.
 */
function handleFile(files: File[]) {
  return perform(() => inspect(files))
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

watch(search, (value, _, cleanup) => {
  const timer = setTimeout(() => {
    filters.query = value
  }, 200)

  cleanup(() => clearTimeout(timer))
})

// Clear the previous batch as soon as typing starts, before the debounced query runs.
watch([search, filters], () => {
  page.value = 0

  if (selected.value.size) {
    selected.value = new Set()
    toast.info(i18n.t('bookmarks.cleared'))
  }
})

watch(
  [owner, filters, links],
  async ([account], _, cleanup) => {
    isQueryReady.value = false

    if (!account) {
      return
    }

    const controller = new AbortController()

    cleanup(() => controller.abort())

    try {
      const result = await queryLibrary(
        account,
        structuredClone(toRaw(filters)),
        savedCounts.value,
        controller.signal,
      )

      if (controller.signal.aborted) {
        return
      }

      ids.value = result.ids
      counts.value = result.counts
      isQueryReady.value = true

      // Remote edits and download progress can remove matches without a filter change.
      if (selected.value.size) {
        const retained = result.ids.filter(id => selected.value.has(id))

        if (retained.length !== selected.value.size) {
          selected.value = new Set(retained)
        }
      }

      page.value = Math.min(
        page.value,
        Math.max(0, Math.ceil(result.ids.length / 50) - 1),
      )
    } catch (error_) {
      if (!controller.signal.aborted) {
        showError(error_)
      }
    }
  },
  { deep: true },
)

watch([ids, page], async (_, __, cleanup) => {
  const account = owner.value

  if (!account) {
    return
  }

  let active = true

  cleanup(() => {
    active = false
  })

  try {
    const current = await readRows(
      account,
      ids.value.slice(page.value * 50, page.value * 50 + 50),
    )

    if (active && owner.value === account) {
      rows.value = current

      if (detail.value) {
        detail.value = current.find(row => row.id === detail.value?.id)
      }
    }
  } catch (error_) {
    if (active && owner.value === account && !controls.value) {
      showError(error_)
    }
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

  perform(async () => {
    await scheduleSourceExpiry()
    await load(initialFilter?.[2], initialFilter?.[1])
  })
  timer = setInterval(() => {
    if (
      owner.value
      && links.value.some(l => ACTIVE_DOWNLOAD_STATES.includes(l.state))
    ) {
      updateLinks(owner.value.viewerId)
    }
  }, 2000)
})

onUnmounted(() => {
  return clearInterval(timer)
})
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background font-sans text-sm text-foreground"
  >
    <SurfaceHeader
      :title="i18n.t('extension.name')"
      class="border-b p-4 sm:px-8"
    >
      <Button
        as="a"
        href="/options.html#bookmarks"
        target="_blank"
        rel="noreferrer"
        variant="ghost"
        size="sm"
        ><UiIcon name="settings" />{{ i18n.t('common.settings') }}</Button
      >
    </SurfaceHeader>
    <p
      v-if="isPrivate"
      class="p-8"
    >
      {{ i18n.t('bookmarks.private') }}
    </p>
    <div
      v-else
      class="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:pt-7 sm:pb-10"
    >
      <div class="mb-3 flex flex-wrap items-center gap-3">
        <h2 class="text-2xl font-semibold">{{ i18n.t('bookmarks.title') }}</h2>
        <div
          v-if="owner && !busy"
          class="w-47 max-w-full"
        >
          <Choice
            @update:model-value="load"
            :model-value="owner.viewerId"
            :options="
              Object.fromEntries(
                accounts.map(a => [a.viewerId, `@${a.handle}`]),
              )
            "
            :label="i18n.t('notes.account')"
          />
        </div>
        <div class="flex flex-wrap gap-2 sm:ml-auto">
          <Button
            @click="start"
            :disabled="busy"
            ><UiIcon name="refresh" />{{
              busy && !controls
                ? i18n.t('common.loading')
                : i18n.t('bookmarks.collect')
            }}</Button
          >
          <Button
            @click="mode = 'backup'"
            :disabled="busy"
            variant="outline"
            >{{ i18n.t('bookmarks.backup') }}</Button
          >
        </div>
      </div>
      <div
        class="space-y-2 text-xs text-muted-foreground"
        role="status"
      >
        <p
          v-if="owner"
          class="flex flex-wrap gap-x-6 gap-y-1"
        >
          <span>{{ i18n.t('bookmarks.accountId', [owner.viewerId]) }}</span>
          <span>{{ i18n.t('bookmarks.total', [owner.count]) }}</span>
          <span>{{
            owner.backup
              ? `${i18n.t('bookmarks.lastBackup')} ${format(owner.backup)}`
              : i18n.t('bookmarks.noBackup')
          }}</span>
        </p>
        <p v-if="last">
          {{ format(last.at) }} ·
          <template v-if="!controls"
            >{{ i18n.t(`bookmarks.${last.status}`) }} ·
          </template>
          {{
            i18n.t('bookmarks.stats', [
              last.pages,
              last.added,
              last.updated,
              last.existing,
              last.skipped,
            ])
          }}
        </p>
        <div
          v-if="controls"
          class="flex flex-wrap items-center gap-2"
        >
          {{ scanLabel }}
          <Button
            @click="togglePause"
            size="sm"
            variant="outline"
            >{{
              i18n.t(controls.paused ? 'archive.resume' : 'archive.pause')
            }}</Button
          >
          <Button
            @click="controls.stopped = true"
            size="sm"
            variant="outline"
            >{{ i18n.t('unfollow.stop') }}</Button
          >
          <Button
            @click="browser.tabs.update(controls.tabId, { active: true })"
            :disabled="!controls.tabId"
            size="sm"
            >{{ i18n.t('bookmarks.waiting') }}</Button
          >
        </div>
      </div>
      <p
        v-if="requestError && !mode"
        class="mt-4 text-destructive"
        role="alert"
      >
        {{ requestError }}
        <Button
          @click="reload"
          size="sm"
          variant="outline"
          >{{ i18n.t('common.retry') }}</Button
        >
      </p>
      <div
        v-if="owner"
        class="mt-6 grid min-w-0 gap-6 border-t pt-5 md:grid-cols-[13rem_minmax(0,1fr)]"
      >
        <aside
          class="hidden space-y-1 md:block **:aria-pressed:bg-highlight **:aria-pressed:text-highlight-foreground **:aria-pressed:font-semibold"
        >
          <Button
            @click="filterBy(state === 'all' ? '' : state)"
            v-for="state in STATES.slice(0, 4)"
            :key="state"
            :aria-pressed="
              (filters.state || 'all') === state && !filters.groups.length
            "
            variant="ghost"
            class="w-full justify-start"
            >{{ i18n.t(`bookmarks.${state}`) }}</Button
          >
          <div
            class="mt-4 flex items-center justify-between border-t pt-3 pl-3 font-semibold"
          >
            {{ i18n.t('notes.groups') }}
            <Button
              @click="editGroup()"
              :disabled="busy"
              :aria-label="i18n.t('bookmarks.create')"
              size="icon-sm"
              variant="ghost"
              ><Plus
            /></Button>
          </div>
          <div
            v-for="group in owner.groups"
            :key="group.id"
            class="flex items-center"
          >
            <Button
              @click="filterBy('', group.id)"
              :aria-pressed="filters.groups.includes(group.id)"
              variant="ghost"
              class="min-w-0 flex-1 justify-start"
              ><Folder /><span class="truncate">{{ group.name }}</span
              ><span class="ml-auto text-xs text-muted-foreground">{{
                counts.get(group.id) || 0
              }}</span></Button
            >
            <Button
              @click="editGroup(group)"
              :disabled="busy"
              :aria-label="`${i18n.t('common.more')} ${group.name}`"
              variant="ghost"
              size="icon-sm"
              ><UiIcon name="more"
            /></Button>
          </div>
        </aside>
        <section class="min-w-0">
          <div
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_9rem]"
          >
            <InputGroup class="col-span-2 min-w-0 sm:col-span-1">
              <InputGroupAddon><Search /></InputGroupAddon
              ><InputGroupInput
                v-model="search"
                :placeholder="i18n.t('bookmarks.search')"
                :aria-label="i18n.t('bookmarks.search')"
                type="search"
                class="text-ellipsis"
              />
            </InputGroup>
            <Button
              @click="mode = 'filter'"
              variant="outline"
              ><SlidersHorizontal />{{ i18n.t('bookmarks.filter') }}</Button
            >
            <Choice
              v-model="filters.sort"
              :options="{
                first: i18n.t('bookmarks.first'),
                asc: i18n.t('bookmarks.asc'),
                desc: i18n.t('bookmarks.desc'),
              }"
              :label="i18n.t('bookmarks.first')"
            />
          </div>
          <div
            v-if="activeLabels.length"
            class="mt-3 flex flex-wrap items-center gap-2 text-xs"
          >
            <span
              v-for="label in activeLabels"
              :key="label"
              class="rounded-md bg-secondary px-2 py-1"
              >{{ label }}</span
            >
            <Button
              @click="reset"
              size="sm"
              variant="ghost"
              >{{ i18n.t('archive.clear') }}</Button
            >
          </div>
          <div
            class="mt-4 flex flex-wrap items-center gap-3 border-b py-3 text-muted-foreground"
          >
            <Label class="flex items-center gap-2"
              ><Checkbox
                @update:model-value="select(rows, !!$event)"
                :disabled="!rows.length"
                :model-value="pageChecked"
              />{{ i18n.t('archive.selectPage') }}</Label
            >
            <Button
              @click="selectAll"
              v-if="pageChecked && selected.size < ids.length"
              size="sm"
              variant="link"
              >{{ i18n.t('bookmarks.selectAll', [ids.length]) }}</Button
            >
            <span class="ml-auto tabular-nums">{{
              i18n.t('bookmarks.results', [ids.length])
            }}</span>
          </div>
          <div
            v-if="!rows.length"
            class="space-y-3 py-16 text-center text-muted-foreground"
          >
            <p>
              {{ i18n.t(owner.count ? 'archive.empty' : 'bookmarks.empty') }}
            </p>
            <Button
              @click="reset"
              v-if="owner.count"
              variant="outline"
              >{{ i18n.t('archive.clear') }}</Button
            >
          </div>
          <article
            v-for="row in rows"
            :key="row.id"
            class="flex gap-3 border-b py-4"
          >
            <Checkbox
              @update:model-value="select([row], !!$event)"
              :model-value="selected.has(row.id)"
              :aria-label="`${i18n.t('archive.select')} ${row.id}`"
              class="mt-1"
            />
            <Button
              @click="openDetail($event, row)"
              variant="ghost"
              class="block h-auto min-w-0 flex-1 space-y-2 rounded-lg p-0 text-left font-normal whitespace-normal hover:bg-muted/50 dark:hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                class="flex w-full flex-wrap items-baseline gap-2 wrap-anywhere"
                ><strong>{{ row.name || `@${row.author}` }}</strong
                ><span
                  v-if="row.name"
                  class="text-muted-foreground"
                  >@{{ row.author }}</span
                ><span
                  :title="format(row.createdAt)"
                  class="ml-auto text-xs text-muted-foreground"
                  >{{ formatPublishedTime(row.createdAt) }}</span
                ></span
              >
              <span
                class="line-clamp-3 leading-relaxed whitespace-pre-wrap wrap-anywhere"
                >{{
                  row.text
                  || i18n.t(row.empty ? 'bookmarks.noText' : 'bookmarks.none')
                }}</span
              >
              <span
                class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
              >
                <span
                  v-for="g in owner.groups.filter(g =>
                    row.groups.includes(g.id),
                  )"
                  :key="g.id"
                  class="rounded-md bg-secondary px-2 py-1 text-secondary-foreground"
                  >{{ g.name }}</span
                >
                <span v-if="row.unavailable">{{
                  i18n.t('bookmarks.unavailable')
                }}</span>
                <span v-if="row.completeness === 'summary' && !row.empty">{{
                  i18n.t('bookmarks.summary')
                }}</span>
                <span
                  v-for="kind in getKinds(row)"
                  :key="kind"
                  class="inline-flex items-center gap-1.25"
                  ><component
                    :is="mediaIcons[kind]"
                    class="size-3.75"
                    aria-hidden="true"
                  />{{ i18n.t(`archive.${kind}`) }}
                  {{
                    row.media.filter(item => item.kind === kind).length
                  }}</span
                >
              </span>
            </Button>
          </article>
          <Pagination
            @update:page="page = $event - 1"
            v-if="ids.length > 50"
            :page="page + 1"
            :items-per-page="50"
            :total="ids.length"
            :aria-label="i18n.t('bookmarks.title')"
            class="items-center gap-3 py-5"
          >
            <PaginationPrevious class="border border-input">{{
              i18n.t('archive.previous')
            }}</PaginationPrevious>
            {{ page + 1 }} / {{ Math.ceil(ids.length / 50) }}
            <PaginationNext class="border border-input">{{
              i18n.t('archive.next')
            }}</PaginationNext>
          </Pagination>
          <div
            v-if="selected.size"
            class="sticky bottom-3 mt-4 flex flex-wrap items-center gap-2 rounded-xl border bg-background p-3 shadow-lg"
          >
            <strong>{{ i18n.t('bookmarks.selected', [selected.size]) }}</strong
            ><Button
              @click="clearSelection"
              :aria-label="i18n.t('selection.clear')"
              size="icon-sm"
              variant="ghost"
              ><UiIcon name="close"
            /></Button>
            <Button
              @click="openAction(action)"
              v-for="action in BATCH_ACTIONS"
              :key="action"
              :disabled="busy"
              :variant="action === 'save' ? 'default' : 'outline'"
              size="sm"
              >{{ i18n.t(`bookmarks.${action}`) }}</Button
            >
            <CollapsibleSection>
              <template #title>
                {{ i18n.t('common.more') }}
              </template>
              <Button
                @click="openAction('remove')"
                :disabled="busy"
                variant="ghost"
                class="text-destructive"
                >{{ i18n.t('bookmarks.remove') }}</Button
              >
            </CollapsibleSection>
          </div>
        </section>
      </div>
      <div
        v-else
        class="mx-auto mt-14 max-w-lg flex flex-col items-center gap-4 rounded-2xl border border-dashed p-8 text-center"
      >
        <Bookmark class="size-9 text-muted-foreground" />
        <h3 class="text-lg font-semibold">{{ i18n.t('bookmarks.empty') }}</h3>
        <p class="leading-relaxed text-muted-foreground">
          {{ i18n.t('bookmarks.privacy') }}
        </p>
        <Button
          @click="mode = 'backup'"
          :disabled="busy"
          variant="outline"
          >{{ i18n.t('bookmarks.restore') }}</Button
        >
      </div>
      <Sheet
        @update:open="closeDetail"
        :open="!!detail"
      >
        <SheetContent
          @close-auto-focus.prevent="trigger?.focus()"
          v-if="detail && owner"
          :style="themeStyle"
          class="w-full overflow-y-auto p-6 wrap-anywhere sm:max-w-xl"
        >
          <SheetTitle>{{ detail.name }} @{{ detail.author }}</SheetTitle>
          <SheetDescription
            >{{ detail.id }} ·
            {{
              i18n.t(
                detail.empty
                  ? 'bookmarks.noText'
                  : `bookmarks.${detail.completeness}`,
              )
            }}</SheetDescription
          >
          <p class="leading-relaxed whitespace-pre-wrap">{{ detail.text }}</p>
          <p v-if="detail.unavailable">{{ i18n.t('bookmarks.unavailable') }}</p>
          <div class="space-y-1 text-xs text-muted-foreground">
            <p>
              {{ i18n.t('bookmarks.published') }} ·
              {{ format(detail.createdAt) }}
            </p>
            <p>
              {{ i18n.t('bookmarks.collected') }} · {{ format(detail.first) }}
            </p>
            <p>{{ i18n.t('bookmarks.seen') }} · {{ format(detail.last) }}</p>
            <p>
              {{ i18n.t('notes.groups') }} ·
              {{
                owner.groups
                  .filter(g => detail?.groups.includes(g.id))
                  .map(g => g.name)
                  .join(' · ') || i18n.t('bookmarks.ungrouped')
              }}
            </p>
          </div>
          <div
            v-for="(item, index) in detail.media"
            :key="index"
            class="rounded-lg border p-3"
          >
            {{ i18n.t(`archive.${item.kind}`) }} {{ index + 1 }} ·
            {{
              item.width
                ? `${item.width} × ${item.height}`
                : item.id || i18n.t('archive.review')
            }}
            <p v-if="item.manual">{{ i18n.t('archive.openPost') }}</p>
            <p
              v-for="link in links.filter(
                l => l.postId === detail?.id && l.index === index + 1,
              )"
              :key="link.key"
            >
              {{ link.filename }} ·
              {{
                link.needsImagePermission
                  ? i18n.t('image.permissionDenied')
                  : i18n.t(DOWNLOAD_STATE_LABELS[link.state])
              }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <Button
              :href="getPostUrl(detail)"
              as="a"
              target="_blank"
              rel="noreferrer"
              >{{ i18n.t('archive.openPost') }}</Button
            >
            <Button
              @click="copyPost"
              variant="outline"
              >{{ i18n.t('browsingHistory.copy') }}</Button
            >
            <Button
              @click="perform(refreshPost)"
              v-if="detail.media.some(m => !m.manual)"
              :disabled="busy"
              variant="outline"
              >{{ i18n.t('bookmarks.refresh') }}</Button
            >
            <Button
              @click="openAction(action, detail)"
              v-for="action in DETAIL_ACTIONS"
              :key="action"
              :disabled="busy"
              variant="outline"
              >{{ i18n.t(`bookmarks.${action}`) }}</Button
            >
          </div>
          <p
            v-if="requestError"
            role="alert"
          >
            {{ requestError }}
          </p>
        </SheetContent></Sheet
      >
      <Dialog
        @update:open="closeDialog"
        :open="!!mode"
      >
        <DialogContent
          v-if="mode"
          :style="themeStyle"
          class="max-h-[90dvh] overflow-y-auto text-sm"
        >
          <DialogTitle>{{
            mode === 'deleteGroup'
              ? i18n.t('notes.delete')
              : i18n.t(`bookmarks.${mode}`)
          }}</DialogTitle>
          <DialogDescription>{{
            i18n.t('bookmarks.privacy')
          }}</DialogDescription>
          <template v-if="mode === 'collect' && detected">
            <p
              v-if="owner && owner.viewerId !== detected.viewerId"
              role="alert"
            >
              {{ i18n.t('bookmarks.mismatch') }} @{{ owner.handle }} → @{{
                detected.handle
              }}
            </p>
            <p>
              {{ i18n.t('bookmarks.confirm', [detected.handle]) }} ·
              {{ detected.viewerId }}
            </p>
            <Button @click="confirmScan"
              >@{{ detected.handle }} ·
              {{ i18n.t('bookmarks.collect') }}</Button
            ></template
          >
          <template v-else-if="mode === 'deleteGroup' && editing"
            ><p>{{ i18n.t('bookmarks.deleteGroup', [editing.name]) }}</p>
            <Button
              @click="perform(deleteGroup)"
              :disabled="busy"
              variant="destructive"
              >{{ i18n.t('notes.delete') }}</Button
            ></template
          >
          <template v-else-if="mode === 'filter' && owner">
            <Choice
              @update:model-value="setState"
              :model-value="filters.state || 'all'"
              :options="
                Object.fromEntries(
                  STATES.map(s => [s, i18n.t(`bookmarks.${s}`)]),
                )
              "
              :label="i18n.t('bookmarks.filter')"
            />
            <div class="flex flex-wrap gap-3">
              <Label
                v-for="kind in KINDS"
                :key="kind"
                class="flex items-center gap-2"
                ><Checkbox
                  @update:model-value="toggleFilter('kinds', kind)"
                  :model-value="filters.kinds.includes(kind)"
                />{{
                  kind === 'text' || kind === 'link'
                    ? i18n.t(`bookmarks.${kind}`)
                    : i18n.t(`archive.${kind}`)
                }}</Label
              >
            </div>
            <Choice
              v-model="filters.date"
              :label="i18n.t('browsingHistory.allDates')"
              :options="{
                first: i18n.t('bookmarks.collected'),
                published: i18n.t('bookmarks.published'),
              }"
            />
            <DateRangePicker
              @select="setDateRange"
              :from="filters.from"
              :to="filters.to"
              allow-partial
            />
            <Label class="flex items-center gap-2"
              ><Checkbox v-model="filters.allGroups" />{{
                i18n.t('bookmarks.matchAll')
              }}</Label
            >
            <div
              v-for="group in owner.groups"
              :key="group.id"
              class="flex items-center justify-between gap-2"
            >
              <Label class="flex min-w-0 items-center gap-2 wrap-anywhere"
                ><Checkbox
                  @update:model-value="toggleFilter('groups', group.id)"
                  :model-value="filters.groups.includes(group.id)"
                />{{ group.name }}</Label
              >
              <Button
                @click="editGroup(group)"
                variant="ghost"
                size="sm"
                >{{ i18n.t('bookmarks.rename') }}</Button
              >
            </div>
            <Button
              @click="editGroup()"
              variant="outline"
              >{{ i18n.t('bookmarks.create') }}</Button
            >
            <div class="flex flex-wrap justify-end gap-2">
              <Button
                @click="reset"
                variant="outline"
                >{{ i18n.t('archive.clear') }}</Button
              ><Button @click="mode = undefined"
                >{{ i18n.t('bookmarks.filtered') }} · {{ ids.length }}</Button
              >
            </div>
          </template>
          <template v-else-if="mode === 'backup'">
            <Button
              @click="openSave(BOOKMARK_SCOPES.all)"
              v-if="owner"
              :disabled="busy"
              >{{ i18n.t('bookmarks.all') }} · {{ owner.count }}</Button
            >
            <Button
              @click="openSave(BOOKMARK_SCOPES.filtered)"
              v-if="isQueryReady && filters.query === search && ids.length"
              :disabled="busy"
              variant="outline"
              >{{ i18n.t('bookmarks.filtered') }} · {{ ids.length }}</Button
            >
            <div class="min-w-0 space-y-2">
              <p>{{ i18n.t('bookmarks.restore') }}</p>
              <JsonFilePicker
                @select="handleFile"
                :disabled="busy"
                :file-name="backupFileName"
                :label="i18n.t('bookmarks.restore')"
                multiple
              />
            </div>
          </template>
          <template v-else-if="restore && backup && preview">
            <p>
              @{{ backup.viewer.handle }} · {{ backup.viewer.viewerId }} ·
              {{ format(backup.at) }} ·
              {{
                backup.scope === BOOKMARK_SCOPES.selected
                  ? i18n.t('bookmarks.selected', [backup.count])
                  : i18n.t(`bookmarks.${backup.scope}`)
              }}
            </p>
            <strong>{{
              i18n.t('bookmarks.merge', [
                restore.added,
                restore.enriched,
                restore.duplicates,
                restore.conflicts.length,
              ])
            }}</strong>
            <div
              v-for="conflict in restore.conflicts"
              :key="conflict.old.id"
              class="rounded-lg border p-3 wrap-anywhere"
            >
              <strong
                >@{{ conflict.old.author }} · {{ conflict.old.id }}</strong
              >
              <p v-if="conflict.overflow">{{ i18n.t('bookmarks.overflow') }}</p>
              <template v-if="conflict.text"
                ><p class="my-2 whitespace-pre-wrap">{{ conflict.old.text }}</p>
                <p class="mb-2 bg-muted p-2 whitespace-pre-wrap">
                  {{ conflict.incoming.text }}
                </p>
                <Label class="flex items-center gap-2"
                  ><Checkbox
                    @update:model-value="toggleReplacement(conflict.old.id)"
                    :model-value="replace.has(conflict.old.id)"
                  />{{ i18n.t('bookmarks.replace') }}</Label
                ></template
              >
            </div>
            <Button
              @click="perform(apply)"
              :disabled="busy"
              >{{
                owner && owner.viewerId !== preview.viewerId
                  ? `@${owner.handle} → `
                  : ''
              }}@{{ preview.handle }} ·
              {{ i18n.t('bookmarks.restore') }}</Button
            >
          </template>
          <SavePanel
            @changed="load()"
            v-else-if="mode === 'save' && preview"
            :rows="target"
            :links
            :scope
            :account="preview"
          />
          <template v-else-if="mode === 'remove' && preview"
            ><p>
              {{
                i18n.t('bookmarks.removeHint', [preview.handle, target.length])
              }}
            </p>
            <Button
              @click="perform(apply)"
              :disabled="busy"
              variant="destructive"
              >{{ i18n.t('bookmarks.remove') }}</Button
            ></template
          >
          <template v-else-if="preview">
            <div class="flex gap-2">
              <Input
                @keydown.enter="!$event.isComposing && perform(saveName)"
                v-model="groupName"
                :placeholder="i18n.t('bookmarks.group')"
                :aria-label="i18n.t('bookmarks.group')"
                maxlength="32"
              />
              <Button
                @click="perform(saveName)"
                v-if="mode !== 'leave'"
                :disabled="busy || !groupName.trim()"
                >{{
                  i18n.t(editing ? 'bookmarks.rename' : 'bookmarks.create')
                }}</Button
              >
            </div>
            <Button
              @click="mode = 'deleteGroup'"
              v-if="editing"
              :disabled="busy"
              variant="outline"
              class="text-destructive"
              >{{ i18n.t('notes.delete') }}</Button
            >
            <template v-if="mode === 'join' || mode === 'leave'">
              <Label
                v-for="group in preview.groups.filter(g =>
                  normalize(g.name).includes(normalize(groupName)),
                )"
                :key="group.id"
                class="flex items-center gap-2 wrap-anywhere"
                ><Checkbox
                  @update:model-value="toggleGroup(group.id)"
                  :model-value="groupIds.includes(group.id)"
                />{{ group.name }}</Label
              >
              <p>
                {{
                  i18n.t('bookmarks.groupStats', [
                    changes.changed.length,
                    changes.existing,
                    changes.skipped,
                  ])
                }}
              </p>
              <Button
                @click="perform(apply)"
                :disabled="busy || !changes.changed.length"
                >{{ i18n.t(`bookmarks.${mode}`) }}</Button
              >
            </template>
          </template>
          <p
            v-if="requestError"
            role="alert"
            class="text-destructive"
          >
            {{ requestError }}
          </p>
        </DialogContent>
      </Dialog>
    </div>
    <Toaster position="bottom-right" />
  </main>
</template>
