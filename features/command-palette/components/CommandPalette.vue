<script lang="ts" setup>
import { Check } from '@lucide/vue'
import { useId } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Command, CommandInput } from '~/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Kbd } from '~/components/ui/kbd'
import { Spinner } from '~/components/ui/spinner'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { DuplicateDownloadNotice } from '~/features/downloads'
import { PREFERENCE_SUBPATHS } from '~/features/preferences/constants/sections'
import { PREFERENCE_MESSAGES } from '~/schemas/preference/messageTypes'
import { usePaletteDownloads } from '../composables/usePaletteDownloads'
import { usePaletteExecution } from '../composables/usePaletteExecution'
import { usePaletteKeyboard } from '../composables/usePaletteKeyboard'
import { usePaletteSearch } from '../composables/usePaletteSearch'
import { openPage } from '../utils/actions'
import { canKeepOpen } from '../utils/commands'
import { findVisibleCommand } from '../utils/selection'
import { getCommandTitle } from '../utils/title'
import { getBindingKey, getCommandKey } from '../utils/toggles'
import CommandActions from './CommandActions.vue'
import PaletteResults from './PaletteResults.vue'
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

const {
  editingId,
  isRunning,
  handleKeydown,
  handleInput,
  handleCompositionEnd,
  handleCompositionStart,
} = usePaletteKeyboard({
  finishEdit,
  openActions,
  editShortcut,
  pinRow,
  execute: executeShortcut,
})

/**
 * Keep download state alive while the user confirms duplicate files.
 */
const downloads = usePaletteDownloads(props.getContext)
/**
 * Keep manual search and execution-time checks on the same preference snapshot.
 */
const search = usePaletteSearch(() =>
  downloads.withDownload(downloads.context.value),
)
/**
 * Track command feedback across retries and duplicate download confirmations.
 */
const { execute, repeatDownload, retry, completed, failure, runningLabel } =
  usePaletteExecution({
    props,
    downloads,
    search,
    isRunning,
    onClose: () => emit('close'),
    onAttention: () => emit('attention'),
    onFeedback: message => emit('feedback', message),
    onManageHidden: manageHidden,
    focusSearch,
  })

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
 * Capture the current label before storage or page changes reorder the list.
 */
const actionTitle = shallowRef('')
/**
 * The footer describes the action for the currently highlighted option.
 */
const highlightedId = shallowRef('')

/**
 * Avoid rendering a dialog while the direct shortcut runner is idle.
 */
const isDialogReady = computed(
  () => props.open && (search.isReady.value || search.hasFailed.value),
)

/**
 * Refresh page media and handle pending download confirmations.
 */
const { refreshContext, duplicateRequests, dismissDuplicates } = downloads

/**
 * Bind search results and command preferences to the open palette.
 */
const {
  query,
  isBrowsing,
  palette,
  unavailableGroups,
  pinnedIds,
  hiddenIds,
  aliases,
  saveAliases,
  isSaving,
  hasPinError,
  togglePin,
  toggleHidden,
} = search

/**
 * Restore keyboard focus after an in-place command.
 */
function focusSearch() {
  searchRef.value?.querySelector('input')?.focus()
}

/**
 * Forward trusted keyboard activations after the search and execution handlers are bound.
 * @param args - Command ID, original event and optional retry and focus behavior.
 */
function executeShortcut(...args: Parameters<typeof execute>) {
  return execute(...args)
}

/**
 * Open the inline action menu only for a currently executable row.
 * @param id - Live command selected by pointer or keyboard.
 */
function openActions(id: string) {
  const item = findVisibleCommand(palette.value, id)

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

  if (findVisibleCommand(palette.value, id)) {
    commandRef.value?.highlightItem(id)
  } else {
    commandRef.value?.highlightFirstItem()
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
      @compositionstart.capture.stop="handleCompositionStart"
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
        <PaletteResults
          @change-search="changeSearch"
          @open-actions="openActions"
          @edit-shortcut="editShortcut"
          @pin-row="pinRow"
          @execute="execute"
          @manage-hidden="manageHidden"
          v-else
          :list-id
          :palette
          :unavailable-groups
          :bindings
          :is-browsing
          :is-running
          :is-saving
          :has-hidden-commands="hiddenIds.length > 0"
        />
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
