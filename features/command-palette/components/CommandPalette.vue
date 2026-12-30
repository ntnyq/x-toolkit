<script lang="ts" setup>
import {
  ArrowRight,
  Check,
  Ellipsis,
  Info,
  Keyboard,
  Pin,
  SearchX,
} from '@lucide/vue'
import { useId } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '~/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Kbd } from '~/components/ui/kbd'
import { Spinner } from '~/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { useSponsorLinks } from '~/composables/useSponsorLinks'
import { SURFACE_MODES } from '~/constants/theme'
import { ASSISTANT_MODES } from '~/features/ai/constants/modes'
import { DuplicateDownloadNotice } from '~/features/downloads'
import { PREFERENCE_SUBPATHS } from '~/features/preferences/constants/sections'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { useFrequency } from '../composables/useFrequency'
import { usePaletteDownloads } from '../composables/usePaletteDownloads'
import { usePinnedCommands } from '../composables/usePinnedCommands'
import { openPage } from '../utils/actions'
import {
  canKeepOpen,
  findBoundCommand,
  getCommandAuthor,
  getCommandPalette,
} from '../utils/commands'
import { getMatchLabel } from '../utils/discovery'
import { getCommandScope } from '../utils/frequency'
import { guardComposition } from '../utils/shortcut'
import { getCommandTitle } from '../utils/title'
import { getBindingKey, getCommandKey } from '../utils/toggles'
import CommandActions from './CommandActions.vue'
import ShortcutRecorder from './ShortcutRecorder.vue'
import type { CommandContext } from '../types'

/**
 * Resolve fresh state before running a highlighted command.
 */
const props = defineProps<{
  /**
   * Resolve the viewer, profile and captured media at call time.
   */
  getContext: () => CommandContext
  /**
   * Reveal the dialog for manual selection or required confirmation.
   */
  open: boolean
  /**
   * Live shortcuts for the trailing hints.
   */
  bindings: Record<string, string>
}>()

/**
 * Release the keyboard capture after dismissal or successful execution.
 */
const emit = defineEmits<{
  /**
   * Dismiss the palette and restore focus.
   */
  close: []
  /**
   * Show errors and duplicate confirmation from a direct action.
   */
  attention: []
  /**
   * Report a completed action after the dialog closes.
   */
  feedback: [message: string]
}>()

/**
 * Visibility of support links outside the About card.
 */
const { showSponsorLinks } = useSponsorLinks()

/**
 * Load optional group ranking before highlighting the first command.
 */
const { usage, recentIds, record, isReady, hasFailed } = useFrequency()
/**
 * Pins remain available with frequency sorting turned off.
 */
const {
  pinnedIds,
  hiddenIds,
  aliases,
  saveAliases,
  isSaving,
  hasPinError,
  togglePin,
  toggleHidden,
} = usePinnedCommands()
/**
 * Keep download state alive while the user confirms duplicate files.
 */
const {
  downloadMessage,
  initialUrl,
  context,
  withDownload,
  refreshContext,
  duplicateRequests,
  confirmDuplicates,
  dismissDuplicates,
  requestError,
} = usePaletteDownloads(props.getContext)

/**
 * Connect the filter to its results without sharing IDs with other overlays.
 */
const listId = useId()
/**
 * Associate keyboard instructions with the search input only.
 */
const helpId = useId()

/**
 * Restore keyboard selection after the new groups have mounted.
 */
const commandRef = useTemplateRef('commandRef')

/**
 * Restore the search input after the inline shortcut editor closes.
 */
const searchRef = useTemplateRef('searchRef')

/**
 * Keep a live region mounted while an editor temporarily replaces the results.
 */
const announcement = shallowRef('')

/**
 * Suspend result navigation while editing the selected command.
 */
const editingId = shallowRef('')
/**
 * Capture the current label before storage or page changes reorder the list.
 */
const actionTitle = shallowRef('')
/**
 * Announce an in-place action without closing the active search.
 */
const completed = shallowRef('')
/**
 * Preserve the user's execution mode when retrying an in-place action.
 */
const shouldRetryInPlace = shallowRef(false)

/**
 * Discard the search text with the dialog instance.
 */
const query = shallowRef('')
/**
 * Show the complete catalog for the current page after an empty search.
 */
const isBrowsing = shallowRef(false)
/**
 * The footer describes the action for the currently highlighted option.
 */
const highlightedId = shallowRef('')

/**
 * Suppress duplicate submissions until the background acknowledges navigation.
 */
const isRunning = shallowRef(false)
/**
 * Retain the query for retries after a failed action.
 */
const failure = shallowRef<{ id: string; message: string }>()
/**
 * Identify the pending action even if a reactive group changes during execution.
 */
const runningLabel = shallowRef('')

/**
 * Avoid rendering a dialog while the direct shortcut runner is idle.
 */
const isDialogReady = computed(
  () => props.open && (isReady.value || hasFailed.value),
)

/**
 * Exclude support from search, pins and recent actions without changing saved commands.
 */
const excludedIds = computed(() =>
  showSponsorLinks.value
    ? hiddenIds.value
    : [...hiddenIds.value, 'settings-support'],
)

/**
 * Derive the visible rows and full available count from the same page snapshot.
 */
const palette = computed(() =>
  getCommandPalette(
    withDownload(context.value),
    query.value,
    usage.value,
    pinnedIds.value,
    excludedIds.value,
    recentIds.value,
    isBrowsing.value,
    aliases.value,
  ),
)

/**
 * Explain a shared prerequisite only once, in order of the best matching title.
 */
const unavailableGroups = computed(() => {
  const groups = new Map<string, typeof palette.value.unavailable>()

  for (const item of palette.value.unavailable) {
    const items = groups.get(item.reason)

    if (items) {
      items.push(item)
    } else {
      groups.set(item.reason, [item])
    }
  }

  return [...groups]
})

/**
 * Track the IME session across browsers that clear isComposing on the final key.
 */
let isComposing = false

/**
 * Announce successful actions that do not open a view or provide their own status.
 * @param id - Command that finished on the current page.
 * @param label - Localized action name for preference changes.
 */
function reportSuccess(id: string, label = '') {
  if (initialUrl !== location.href) {
    return
  }

  if (id === 'download' && downloadMessage.value) {
    emit('feedback', downloadMessage.value)
  } else if (
    [
      'clean',
      'markdown',
      'fx',
      'vx',
      'postId',
      'text',
      'authorHandle',
      'authorProfile',
    ].includes(id)
  ) {
    emit('feedback', i18n.t('commandPalette.copied'))
  } else if (id === 'read') {
    emit('feedback', i18n.t('commandPalette.markedRead'))
  } else if (id === 'unread') {
    emit('feedback', i18n.t('commandPalette.markedUnread'))
  } else if (id === 'markAll') {
    emit('feedback', i18n.t('commandPalette.markedAll'))
  } else if (
    [
      ...Object.values(SURFACE_MODES),
      'pauseHistory',
      'resumeHistory',
      'pauseCleanup',
      'resumeCleanup',
      'showAds',
      'hideAds',
      'showReplies',
      'hideReplies',
      'revealReading',
      'restoreReading',
    ].includes(id)
  ) {
    emit('feedback', i18n.t('commandPalette.completed', [label]))
  }
}

/**
 * Open the inline action menu only for a currently executable row.
 * @param id - Live command selected by pointer or keyboard.
 */
function openActions(id: string) {
  const item = palette.value.groups
    .flatMap(group => group.items)
    .find(item => item.id === id)

  if (item && !isRunning.value && !duplicateRequests.value.length) {
    commandRef.value?.highlightItem(id)
    actionTitle.value = item.label
    editingId.value = id
  }
}

/**
 * Close only after the latest alias list has been written successfully.
 * @param names - Validated names from the inline editor.
 */
async function updateAliases(names: string[]) {
  const id = editingId.value

  if ((await saveAliases(getCommandKey(id), names)) && editingId.value === id) {
    announcement.value = i18n.t('commandPalette.completed', [
      i18n.t('commandPalette.saveAliases'),
    ])
    finishEdit()
  }
}

/**
 * Reuse the existing controls and their validation without selecting a result.
 * @param action - Preference to change on the selected command.
 */
function changeAction(action: 'pin' | 'hide') {
  const key = getCommandKey(editingId.value)

  if (action === 'pin') {
    pinRow(editingId.value)
  } else {
    toggleHidden(key).then(saved => {
      if (saved) {
        announcement.value = `${i18n.t('commandPalette.hidden')} · ${getCommandTitle(key)}`
      }
    })
  }

  finishEdit()
}

/**
 * Keep the trusted user gesture while returning focus to the search input.
 * @param event - Activation of the menu's run action.
 */
function runFromMenu(event: Event) {
  if (!event.isTrusted || (event instanceof KeyboardEvent && event.repeat)) {
    return
  }

  const id = editingId.value

  finishEdit()
  execute(id, event, false, true)
}

/**
 * Keep the clicked pin associated with its row even when the pointer skips the option.
 * @param id - Command whose pin button was activated.
 */
async function pinRow(id: string) {
  const key = getCommandKey(id)
  const label = pinnedIds.value?.includes(key)
    ? 'commandPalette.unpin'
    : 'commandPalette.pin'

  commandRef.value?.highlightItem(id)

  if (await togglePin(key)) {
    announcement.value = i18n.t('commandPalette.completed', [
      `${i18n.t(label)} · ${getCommandTitle(id)}`,
    ])
  }
}

/**
 * Keep the selected row and query intact across a shortcut edit.
 * @param id - Command selected with the keyboard or its edit button.
 */
function editShortcut(id: string) {
  if (id && !isRunning.value && !duplicateRequests.value.length) {
    commandRef.value?.highlightItem(id)
    editingId.value = id
  }
}

/**
 * Return focus to the original command, falling back to the first live result.
 */
async function finishEdit() {
  const id = editingId.value

  editingId.value = ''
  actionTitle.value = ''
  await nextTick()
  searchRef.value?.querySelector('input')?.focus()

  if (
    palette.value.groups.some(group => group.items.some(item => item.id === id))
  ) {
    commandRef.value?.highlightItem(id)
  } else {
    commandRef.value?.highlightFirstItem()
  }
}

/**
 * Shift+Enter changes the pin without executing the command.
 * Reka normally converts Enter to an untrusted click. Execute the highlighted
 * row with the original keyboard event so post actions keep their trust checks.
 * @param event - Key pressed inside the palette.
 */
function handleKeydown(event: KeyboardEvent) {
  guardComposition(event, isComposing)

  if (editingId.value) {
    if (event.key === 'Escape' && !event.isComposing && !isComposing) {
      event.preventDefault()
      event.stopPropagation()
      finishEdit()
    }

    return
  }

  if (
    !['Enter', 'F2', 'F10', 'ContextMenu'].includes(event.key)
    || (event.key === 'F10' && !event.shiftKey)
    || event.isComposing
    || isComposing
    || event.altKey
    || (event.key !== 'Enter' && (event.ctrlKey || event.metaKey))
    || !(event.target instanceof HTMLInputElement)
  ) {
    return
  }

  const row = event.target
    .closest('[data-slot="command"]')
    ?.querySelector<HTMLElement>('[data-command-id][data-highlighted]')
  const { commandId: id } = row?.dataset ?? {}

  if (id) {
    event.preventDefault()
    event.stopPropagation()

    if (!event.repeat && event.isTrusted && !isRunning.value) {
      if (event.key === 'F10' || event.key === 'ContextMenu') {
        openActions(id)
      } else if (event.key === 'F2') {
        editShortcut(id)
      } else if (event.ctrlKey || event.metaKey) {
        if (!event.shiftKey && canKeepOpen(id)) {
          execute(id, event, false, true)
        }
      } else if (event.shiftKey) {
        pinRow(id)
      } else {
        execute(id, event)
      }
    }
  }
}

/**
 * Intercept preedit input before the listbox filters incomplete text.
 * @param event - Input from the search field inside the shadow dialog.
 */
function handleInput(event: Event) {
  if (isComposing) {
    event.stopPropagation()
  }
}

/**
 * Reka reads the composition event target on the next tick, when the shadow
 * boundary has cleared it. Dispatch the committed value synchronously instead.
 * @param event - Final composition event from the search field.
 */
function handleCompositionEnd(event: CompositionEvent) {
  isComposing = false

  if (event.target instanceof HTMLInputElement) {
    event.target.dispatchEvent(new Event('input', { bubbles: true }))
  }
}

/**
 * Update filters without executing a command or leaving focus on the button.
 * @param text - Replacement query including the optional category.
 * @param browse - Explicitly expand the full list after clearing the query.
 */
async function changeSearch(text: string, browse = false) {
  query.value = text
  isBrowsing.value = browse
  failure.value = undefined
  await nextTick()
  searchRef.value?.querySelector('input')?.focus()
  commandRef.value?.highlightFirstItem()
}

/**
 * Open the existing management view without revealing hidden titles on X.
 */
async function manageHidden() {
  if (isRunning.value) {
    return
  }

  isRunning.value = true
  runningLabel.value = i18n.t('commandPalette.manageHidden')
  failure.value = undefined

  try {
    await openPage({
      type: PREFERENCE_MESSAGES.openSettings,
      section: PREFERENCE_SUBPATHS.hiddenCommands,
    })
    emit('close')
  } catch {
    failure.value = {
      id: 'manageHidden',
      message: i18n.t('commandPalette.openFailed'),
    }
  } finally {
    isRunning.value = false
  }
}

/**
 * Use translated reasons instead of raw browser errors or clipboard contents.
 * @param id - Direction that was actually attempted.
 */
function reportFailure(id: string) {
  let message = i18n.t('errors.actionFailed')

  if (id === 'download') {
    message = requestError.value || i18n.t('errors.downloadFailed')
  } else if (
    [
      'postId',
      'clean',
      'markdown',
      'fx',
      'vx',
      'authorProfile',
      'authorHandle',
      'text',
    ].includes(id)
  ) {
    message = i18n.t('commandPalette.copyFailed')
  } else if (
    id.startsWith('settings')
    || [
      'shortcuts',
      'changelog',
      'help',
      'history',
      'bookmarks',
      'archive',
      'visibility',
      'note',
    ].includes(id)
  ) {
    message = i18n.t('commandPalette.openFailed')
  } else if (
    [
      'pauseHistory',
      'pauseCleanup',
      'read',
      'markAll',
      'showAds',
      ...Object.values(SURFACE_MODES),
    ].includes(getCommandKey(id))
  ) {
    message = i18n.t('commandPalette.updateFailed')
  }

  failure.value = { id, message }
}

/**
 * Ignore a stale selection after a route or viewer change.
 * @param id - Stable command ID supplied by the selected row.
 * @param event - Original keyboard or pointer activation.
 * @param retrying - Revalidate a failed shortcut even outside the default list.
 * @param keepOpen - Preserve the active query for eligible in-place commands.
 */
async function execute(
  id: string,
  event: Event,
  retrying = false,
  keepOpen = false,
) {
  if (!event.isTrusted || duplicateRequests.value.length) {
    return
  }

  if (initialUrl !== location.href) {
    emit('close')

    return
  }

  if (isRunning.value) {
    return
  }

  const direct = !props.open
  const fresh = props.getContext()

  if (direct) {
    refreshContext()
  }

  if (
    !direct
    && (context.value.historyViewer !== fresh.historyViewer
      || (context.value.post?.focused
        && context.value.post.links.clean !== fresh.post?.links.clean)
      || ((id.startsWith('author') || id === 'openAuthor')
        && (getCommandAuthor(context.value) !== getCommandAuthor(fresh)
          || context.value.bookmarkViewer !== fresh.bookmarkViewer)))
  ) {
    emit('close')

    return
  }

  const action =
    direct || retrying
      ? findBoundCommand(withDownload(fresh), id, props.bindings)
      : getCommandPalette(
          withDownload(fresh),
          query.value,
          usage.value,
          pinnedIds.value,
          excludedIds.value,
          recentIds.value,
          isBrowsing.value,
          aliases.value,
        )
          .groups.flatMap(group => group.items)
          .find(item => item.id === id)

  if (!action || (retrying && action.id !== id)) {
    if (!direct) {
      failure.value = { id: '', message: i18n.t('commandPalette.stale') }
    }

    return
  }

  // The action can navigate or change the active player before it resolves.
  const scope = getCommandScope(fresh)

  if (direct) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  isRunning.value = true
  completed.value = ''
  shouldRetryInPlace.value = keepOpen
  runningLabel.value = action.label
  failure.value = undefined

  try {
    if (
      [
        'reader',
        'card',
        ASSISTANT_MODES.translate,
        ASSISTANT_MODES.summary,
        'reply',
      ].includes(id)
    ) {
      fresh.releaseFocus?.()
    }

    const result = await action.run(event)

    if (id === 'download' && !result) {
      if (!duplicateRequests.value.length) {
        reportFailure(action.id)
      }

      return
    }

    record(getCommandKey(action.id), scope)

    if (
      keepOpen
      && !direct
      && canKeepOpen(action.id)
      && initialUrl === location.href
    ) {
      completed.value = action.label
      refreshContext()
      await nextTick()
      searchRef.value?.querySelector('input')?.focus()
    } else {
      reportSuccess(action.id, action.label)
      emit('close')
    }
  } catch {
    reportFailure(action.id)
  } finally {
    isRunning.value = false

    if (
      direct
      && (failure.value || duplicateRequests.value.length)
      && initialUrl === location.href
    ) {
      emit('attention')
    }
  }
}

/**
 * Count duplicate downloads only after explicit confirmation succeeds.
 * @param event - User click on the repeat-download button.
 */
async function repeatDownload(event: MouseEvent) {
  if (
    !event.isTrusted
    || isRunning.value
    || initialUrl !== location.href
    || !props.getContext().post?.media
  ) {
    return
  }

  // The action can navigate or change the active player before it resolves.
  const { scope } = palette.value

  isRunning.value = true
  runningLabel.value = i18n.t('commandPalette.download')
  failure.value = undefined

  try {
    if (await confirmDuplicates()) {
      reportSuccess('download')
      record('download', scope)
      emit('close')
    } else {
      reportFailure('download')
    }
  } catch {
    reportFailure('download')
  } finally {
    isRunning.value = false
  }
}

/**
 * Re-resolve the original direction and its live target on a trusted retry.
 * @param event - User activation of the retry button.
 */
function retry(event: MouseEvent) {
  const id = failure.value?.id

  if (!event.isTrusted || !id) {
    return
  }

  if (id === 'manageHidden') {
    manageHidden()
  } else if (duplicateRequests.value.length) {
    repeatDownload(event)
  } else {
    execute(id, event, true, shouldRetryInPlace.value)
  }
}

watch(query, value => {
  completed.value = ''

  if (value) {
    isBrowsing.value = false
  }

  failure.value = undefined
})

// Shortcut runners can mount before a video or focused post exists. The parent
// captures its source-bound handlers just before updating the open prop.
watch(
  () => props.open,
  open => {
    if (open && !duplicateRequests.value.length) {
      refreshContext()
    }
  },
)

watch(
  () =>
    props.open
      ? {
          query: query.value,
          ids: palette.value.groups.flatMap(group =>
            group.items.map(item => item.id),
          ),
        }
      : undefined,
  (current, previous) => {
    if (!current?.ids.length) {
      highlightedId.value = ''

      return
    }

    const id = highlightedId.value
    const index = previous?.ids.indexOf(id) ?? -1

    if (current.query !== previous?.query || index < 0) {
      commandRef.value?.highlightFirstItem()

      return
    }

    // Unpinning a search-only command removes it from the default list.
    const next = current.ids.includes(id)
      ? id
      : current.ids[Math.min(index, current.ids.length - 1)]

    if (next) {
      commandRef.value?.highlightItem(next)
    }
  },
  { flush: 'post' },
)

defineExpose({
  execute,
})
</script>

<template>
  <Dialog
    @update:open="emit('close')"
    v-if="isDialogReady && pinnedIds"
    open
  >
    <DialogContent
      @compositionstart.capture.stop="isComposing = true"
      @compositionend.capture.stop="handleCompositionEnd"
      @input.capture="handleInput"
      @escape-key-down="editingId && $event.preventDefault()"
      @keydown.capture="handleKeydown"
      @keydown.esc.stop="emit('close')"
      @keydown.stop
      @close-auto-focus.prevent
      :show-close-button="false"
      class="pointer-events-auto max-h-[90dvh] gap-0 overflow-hidden p-0 sm:max-w-[min(640px,100%-2rem)]"
    >
      <DialogTitle class="sr-only">{{
        i18n.t('commandPalette.title')
      }}</DialogTitle>
      <DialogDescription class="sr-only">{{
        i18n.t('commandPalette.search')
      }}</DialogDescription>
      <span
        role="status"
        aria-atomic="true"
        class="sr-only"
        >{{ announcement }}</span
      >
      <span
        :id="helpId"
        class="sr-only"
        >{{ i18n.t('commandPalette.keyboardHelp') }}</span
      >
      <CommandActions
        @cancel="finishEdit"
        @pin="changeAction('pin')"
        @hide="changeAction('hide')"
        @shortcut="actionTitle = ''"
        @save="updateAliases"
        @run="runFromMenu"
        v-if="actionTitle"
        :title="actionTitle"
        :pinned="pinnedIds.includes(getCommandKey(editingId))"
        :existing-aliases="aliases[getCommandKey(editingId)] ?? []"
        :saving="isSaving"
        :failed="hasPinError"
        :repeatable="canKeepOpen(editingId)"
      />
      <ShortcutRecorder
        @done="finishEdit"
        @cancel="finishEdit"
        v-else-if="editingId"
        :id="getBindingKey(editingId, bindings)"
      />
      <Command
        @highlight="highlightedId = String($event?.value ?? '')"
        @pointerleave.self.capture.stop
        v-show="!editingId"
        ref="commandRef"
        :model-value="highlightedId"
        class="h-auto"
      >
        <div
          ref="searchRef"
          class="relative **:data-[slot=command-input-wrapper]:h-12 **:data-[slot=command-input-wrapper]:pr-14"
        >
          <CommandInput
            v-model="query"
            :aria-expanded="!duplicateRequests.length"
            :aria-controls="duplicateRequests.length ? undefined : listId"
            :aria-describedby="helpId"
            :readonly="isRunning"
            :placeholder="i18n.t('commandPalette.search')"
            :aria-label="i18n.t('commandPalette.search')"
            role="combobox"
            aria-autocomplete="list"
          />
          <Button
            @click="emit('close')"
            :aria-label="i18n.t('panel.close')"
            variant="ghost"
            size="xs"
            type="button"
            class="h-auto p-0 absolute right-3 top-1/2 -translate-y-1/2"
          >
            <Kbd>Esc</Kbd>
          </Button>
        </div>
        <ToggleGroup
          @update:model-value="
            changeSearch($event ? `${$event} ${palette.terms}` : palette.terms)
          "
          v-if="!duplicateRequests.length"
          :aria-label="i18n.t('commandPalette.categoryAll')"
          :model-value="palette.token"
          :disabled="isRunning"
          class="rounded-none border-b bg-transparent px-3 py-2"
          allow-deselect
          wrap
        >
          <ToggleGroupItem
            @mousedown.prevent
            v-for="filter in palette.categories"
            :key="filter.key"
            :value="filter.token"
            class="min-h-6 px-2 aria-pressed:bg-primary aria-pressed:text-primary-foreground forced-colors:aria-pressed:outline-solid forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:outline-[Highlight]"
            >{{ filter.token }}</ToggleGroupItem
          >
        </ToggleGroup>
        <DuplicateDownloadNotice
          @confirm="repeatDownload"
          @dismiss="dismissDuplicates"
          v-if="duplicateRequests.length"
          :count="duplicateRequests.length"
          :disabled="isRunning"
        />
        <CommandList
          v-else
          :aria-label="i18n.t('commandPalette.title')"
          :aria-busy="isRunning"
          :id="listId"
          class="max-h-[min(56dvh,560px)] overscroll-contain"
        >
          <div
            v-if="isBrowsing"
            class="flex items-center justify-between border-b px-4 py-2 text-xs text-muted-foreground"
          >
            {{ i18n.t('commandPalette.allCommands') }}
            <Button
              @click="changeSearch('')"
              variant="ghost"
              size="sm"
              >{{ i18n.t('common.cancel') }}</Button
            >
          </div>
          <div
            v-if="!palette.groups.length && !palette.unavailable.length"
            class="flex flex-col items-center gap-2 px-4 py-5 text-center"
          >
            <SearchX class="size-6 text-muted-foreground" />
            <p class="text-sm font-medium">
              {{ i18n.t('commandPalette.empty') }}
            </p>
            <p class="text-xs text-muted-foreground">
              {{ i18n.t('commandPalette.noMatchHint') }}
            </p>
            <div
              v-if="palette.suggestions.length"
              :aria-label="i18n.t('commandPalette.suggestions')"
              class="mt-1 flex flex-wrap justify-center gap-2"
            >
              <Button
                @mousedown.prevent
                @click="
                  changeSearch(
                    palette.token ? `${palette.token} ${label}` : label,
                  )
                "
                v-for="label in palette.suggestions"
                :key="label"
                variant="outline"
                size="sm"
                class="h-auto max-w-full whitespace-normal text-xs"
                >{{ label }}</Button
              >
            </div>
          </div>
          <CommandGroup
            v-for="group in palette.groups"
            :key="group.heading"
            :heading="group.heading"
            class="border-b p-1.5 last:border-0"
          >
            <div
              @contextmenu.prevent.stop="openActions(item.id)"
              v-for="item in group.items"
              :key="item.id"
              class="group/row relative"
            >
              <CommandItem
                @select="execute(item.id, $event.detail.originalEvent)"
                :value="item.id"
                :data-command-id="item.id"
                :aria-keyshortcuts="
                  canKeepOpen(item.id)
                    ? 'Shift+Enter F2 Shift+F10 Control+Enter Meta+Enter'
                    : 'Shift+Enter F2 Shift+F10'
                "
                class="cursor-pointer gap-3 py-2 pr-27 pl-3 outline-none forced-colors:data-highlighted:outline-solid forced-colors:data-highlighted:outline-2 forced-colors:data-highlighted:-outline-offset-2 forced-colors:data-highlighted:outline-[Highlight] contrast-more:data-highlighted:ring-2 contrast-more:data-highlighted:ring-inset"
              >
                <component :is="item.icon" />
                <span
                  v-if="item.isPinned"
                  class="sr-only"
                  >{{ i18n.t('commandPalette.pinned') }}</span
                >
                <span
                  class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2"
                >
                  <span
                    >{{ item.label.slice(0, item.start)
                    }}<strong class="text-primary">{{
                      item.label.slice(item.start, item.end)
                    }}</strong>{{ item.label.slice(item.end) }}</span
                  >
                  <span
                    v-if="item.hint"
                    class="break-all text-xs text-muted-foreground"
                    >{{ getMatchLabel(item.rank) }} · {{ item.hint }}</span
                  >
                  <span
                    v-if="item.status"
                    class="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
                    >{{ item.status }}</span
                  >
                  <span
                    v-if="item.target"
                    class="break-all text-xs text-muted-foreground sm:ml-auto"
                    >{{ item.target }}</span
                  >
                </span>
                <span
                  v-if="item.count"
                  class="ml-auto rounded-md bg-muted px-2 text-xs tabular-nums"
                  >{{ item.count }}</span
                >
                <span
                  v-if="item.id.startsWith('settings-') && item.isSettings"
                  class="ml-auto text-xs text-muted-foreground"
                  >{{ i18n.t('common.settings') }}</span
                >
                <Kbd
                  v-if="bindings[getBindingKey(item.id, bindings)]"
                  :class="{ 'ml-auto': !item.count && !item.isSettings }"
                  class="shrink-0"
                  >{{ bindings[getBindingKey(item.id, bindings)] }}</Kbd
                >
              </CommandItem>
              <Button
                @mousedown.prevent
                @click.stop="$event.isTrusted && editShortcut(item.id)"
                :aria-label="`${i18n.t('commandPalette.editBinding')} · ${item.label}`"
                :title="`${i18n.t('commandPalette.editBinding')} (F2)`"
                :disabled="isRunning"
                :data-edit-id="item.id"
                tabindex="-1"
                variant="ghost"
                size="icon-sm"
                class="absolute top-1/2 right-17 -translate-y-1/2 cursor-pointer text-muted-foreground opacity-0 group-hover/row:opacity-100 group-has-data-highlighted/row:opacity-100 hover:text-foreground pointer-coarse:opacity-100"
                ><Keyboard class="size-4"
              /></Button>
              <Button
                @mousedown.prevent
                @click.stop="openActions(item.id)"
                :aria-label="`${i18n.t('common.more')} · ${item.label}`"
                :title="`${i18n.t('common.more')} (Shift + F10)`"
                :disabled="isRunning"
                :data-actions-id="item.id"
                tabindex="-1"
                variant="ghost"
                size="icon-sm"
                class="absolute top-1/2 right-9 -translate-y-1/2 cursor-pointer text-muted-foreground opacity-0 group-hover/row:opacity-100 group-has-data-highlighted/row:opacity-100 hover:text-foreground pointer-coarse:opacity-100"
                ><Ellipsis
              /></Button>
              <Button
                @mousedown.prevent
                @click.stop="$event.isTrusted && pinRow(item.id)"
                :aria-label="`${i18n.t(
                  item.isPinned ? 'commandPalette.unpin' : 'commandPalette.pin',
                )} · ${item.label}`"
                :title="`${i18n.t(
                  item.isPinned ? 'commandPalette.unpin' : 'commandPalette.pin',
                )} (Shift + Enter)`"
                :aria-pressed="item.isPinned"
                :disabled="isSaving || isRunning"
                :data-pin-id="item.id"
                :class="{
                  'opacity-0 group-hover/row:opacity-100 group-has-data-highlighted/row:opacity-100 pointer-coarse:opacity-100':
                    !item.isPinned,
                }"
                tabindex="-1"
                variant="ghost"
                size="icon-sm"
                class="absolute top-1/2 right-1 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground aria-pressed:text-primary"
              >
                <Pin
                  :class="{ 'fill-current': item.isPinned }"
                  class="size-3.5"
                />
              </Button>
            </div>
          </CommandGroup>
          <div
            v-if="palette.unavailable.length"
            class="space-y-2 border-t px-4 py-3 text-sm first:border-0"
          >
            <p
              class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
            >
              <Info class="size-3.5" />{{
                i18n.t('commandPalette.unavailable')
              }}
            </p>
            <div
              v-for="[reason, items] in unavailableGroups"
              :key="reason"
              aria-disabled="true"
              class="space-y-1 py-1"
            >
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="item in items"
                  :key="item.key"
                  :data-unavailable-id="item.key"
                  class="rounded-sm bg-muted px-1.5 py-0.5 text-xs"
                  >{{ item.title
                  }}<span
                    v-if="item.hint"
                    class="ml-1 text-muted-foreground"
                    >{{ getMatchLabel(item.rank) }} · {{ item.hint }}</span
                  ></span
                >
              </div>
              <p class="text-xs text-muted-foreground">{{ reason }}</p>
            </div>
          </div>
          <div
            v-if="!palette.groups.length"
            class="flex flex-wrap justify-center gap-2 border-t p-2"
          >
            <Button
              @mousedown.prevent
              @click="changeSearch('', true)"
              v-if="!isBrowsing && palette.total"
              variant="ghost"
              size="sm"
              >{{ i18n.t('commandPalette.browse') }}<ArrowRight
            /></Button>
            <Button
              @click="manageHidden"
              v-if="hiddenIds.length"
              variant="ghost"
              size="sm"
              >{{ i18n.t('commandPalette.manageHidden') }}</Button
            >
          </div>
        </CommandList>
        <div
          class="flex flex-wrap items-center gap-1.5 border-t p-2 text-xs text-muted-foreground sm:gap-2 sm:px-3"
        >
          <span
            v-if="isRunning"
            role="status"
            class="inline-flex items-center gap-2 text-foreground"
          >
            <Spinner />{{ i18n.t('commandPalette.running', [runningLabel]) }}
          </span>
          <div
            v-else-if="failure || hasPinError"
            role="alert"
            class="flex w-full items-center justify-between gap-2 text-destructive"
          >
            {{ failure?.message || i18n.t('settings.saveFailed') }}
            <Button
              @click="retry"
              v-if="failure?.id"
              variant="outline"
              size="sm"
              class="h-7 text-xs text-foreground"
              >{{ i18n.t('common.retry') }}</Button
            >
          </div>
          <template v-else>
            <span
              v-if="completed"
              role="status"
              class="flex w-full items-center gap-1 text-foreground"
            >
              <Check class="size-4" />{{
                i18n.t('commandPalette.keptOpen', [completed])
              }}
            </span>
            <template v-if="palette.groups.length && !duplicateRequests.length">
              <Kbd>↑ ↓</Kbd>{{ i18n.t('commandPalette.select') }}<Kbd>↵</Kbd
              >{{ i18n.t('commandPalette.run') }}
              <span class="inline-flex items-center gap-1">
                <Kbd>⇧ ↵</Kbd
                >{{
                  i18n.t(
                    pinnedIds.includes(getCommandKey(highlightedId))
                      ? 'commandPalette.unpin'
                      : 'commandPalette.pin',
                  )
                }}
              </span>
              <Button
                @mousedown.prevent
                @click="editShortcut(highlightedId)"
                variant="ghost"
                size="xs"
                type="button"
                class="h-auto p-0 cursor-pointer gap-1 hover:text-foreground"
              >
                <Kbd>F2</Kbd>{{ i18n.t('commandPalette.editBinding') }}
              </Button>
              <span
                v-if="canKeepOpen(highlightedId)"
                class="inline-flex items-center gap-1"
              >
                <Kbd>Ctrl / ⌘ ↵</Kbd>{{ i18n.t('commandPalette.keepOpen') }}
              </span>
            </template>
            <span
              role="status"
              aria-atomic="true"
              class="ms-auto tabular-nums"
              >{{
                palette.matched === undefined
                  ? i18n.t('commandPalette.available', [String(palette.total)])
                  : i18n.t('commandPalette.matches', [
                      String(palette.matched),
                      String(palette.total),
                    ])
              }}<span
                v-if="palette.unavailable.length"
                class="sr-only"
              >
                · {{ i18n.t('commandPalette.unavailable') }}
                {{ palette.unavailable.length }} ·
                {{
                  unavailableGroups.map(([reason]) => reason).join(' ')
                }}</span
              ></span
            ></template
          >
        </div>
      </Command>
    </DialogContent>
  </Dialog>
</template>
