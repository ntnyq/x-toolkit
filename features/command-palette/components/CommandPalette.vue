<script lang="ts" setup>
import { i18n } from '#i18n'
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
import { DuplicateDownloadNotice } from '~/features/downloads'
import { useFrequency } from '../composables/useFrequency'
import { usePaletteDownloads } from '../composables/usePaletteDownloads'
import { getCommandAuthor, getCommandPalette } from '../utils/commands'
import { guardComposition } from '../utils/shortcut'
import type { CommandContext } from '../types'

/**
 * Resolve fresh state before running a highlighted command.
 */
const props = defineProps<{
  /**
   * Resolve the viewer, profile and captured media at call time.
   */
  getContext: () => CommandContext
}>()

/**
 * Release the keyboard capture after dismissal or successful execution.
 */
const emit = defineEmits<{
  /**
   * Dismiss the palette and restore focus.
   */
  close: []
}>()

/**
 * Load optional group ranking before highlighting the first command.
 */
const { usage, record, isReady, hasFailed } = useFrequency()
/**
 * Keep download state alive while the user confirms duplicate files.
 */
const {
  initialUrl,
  context,
  withDownload,
  duplicateRequests,
  confirmDuplicates,
  dismissDuplicates,
  requestError,
} = usePaletteDownloads(props.getContext)

/**
 * Discard the search text with the dialog instance.
 */
const query = shallowRef('')
/**
 * Suppress duplicate submissions until the background acknowledges navigation.
 */
const isRunning = shallowRef(false)
/**
 * Retain the query for retries after a failed action.
 */
const hasError = shallowRef(false)

/**
 * Derive the visible rows and full available count from the same page snapshot.
 */
const palette = computed(() =>
  getCommandPalette(withDownload(context.value), query.value, usage.value),
)

/**
 * Track the IME session across browsers that clear isComposing on the final key.
 */
let isComposing = false

/**
 * Reka normally converts Enter to an untrusted click. Execute the highlighted
 * row with the original keyboard event so post actions keep their trust checks.
 * @param event - Key pressed inside the palette.
 */
function handleKeydown(event: KeyboardEvent) {
  guardComposition(event, isComposing)

  if (
    event.key !== 'Enter'
    || event.isComposing
    || isComposing
    || event.altKey
    || event.ctrlKey
    || event.metaKey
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

    if (!event.repeat) {
      execute(id, event)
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
 * Ignore a stale selection after a route or viewer change.
 * @param id - Stable command ID supplied by the selected row.
 * @param event - Original keyboard or pointer activation.
 */
async function execute(id: string, event: Event) {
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

  const fresh = props.getContext()

  if (
    context.value.historyViewer !== fresh.historyViewer
    || (context.value.post?.focused
      && context.value.post.links.clean !== fresh.post?.links.clean)
    || ((id.startsWith('author') || id === 'openAuthor')
      && (getCommandAuthor(context.value) !== getCommandAuthor(fresh)
        || context.value.bookmarkViewer !== fresh.bookmarkViewer))
  ) {
    emit('close')

    return
  }

  const action = getCommandPalette(
    withDownload(fresh),
    query.value,
    usage.value,
  )
    .groups.flatMap(group => group.items)
    .find(item => item.id === id)

  if (!action) {
    return
  }

  isRunning.value = true

  try {
    if (['reader', 'card', 'translate', 'summary', 'reply'].includes(id)) {
      fresh.releaseFocus?.()
    }

    const result = await action.run(event)

    if (id === 'download' && !result) {
      hasError.value = !duplicateRequests.value.length

      return
    }

    record(id)
    emit('close')
  } catch {
    hasError.value = true
  } finally {
    isRunning.value = false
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

  isRunning.value = true

  try {
    if (await confirmDuplicates()) {
      record('download')
      emit('close')
    } else {
      hasError.value = true
    }
  } catch {
    hasError.value = true
  } finally {
    isRunning.value = false
  }
}
</script>

<template>
  <Dialog
    @update:open="emit('close')"
    v-if="isReady || hasFailed"
    open
  >
    <DialogContent
      @compositionstart.capture.stop="isComposing = true"
      @compositionend.capture.stop="handleCompositionEnd"
      @input.capture="handleInput"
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
      <Command class="h-auto">
        <div
          class="relative **:data-[slot=command-input-wrapper]:h-12 **:data-[slot=command-input-wrapper]:pr-14"
        >
          <CommandInput
            v-model="query"
            :placeholder="i18n.t('commandPalette.search')"
            :aria-label="i18n.t('commandPalette.search')"
          />
          <button
            @click="emit('close')"
            :aria-label="i18n.t('panel.close')"
            type="button"
            class="absolute right-3 top-1/2 -translate-y-1/2"
          >
            <Kbd>Esc</Kbd>
          </button>
        </div>
        <DuplicateDownloadNotice
          @confirm="repeatDownload"
          @dismiss="dismissDuplicates"
          v-if="duplicateRequests.length"
          :count="duplicateRequests.length"
          :disabled="isRunning"
        />
        <CommandList
          v-else
          class="max-h-[min(56dvh,560px)] overscroll-contain"
        >
          <p
            v-if="!palette.groups.length"
            class="p-6 text-center text-sm text-muted-foreground"
          >
            {{ i18n.t('commandPalette.empty') }}
          </p>
          <CommandGroup
            v-for="group in palette.groups"
            :key="group.heading"
            :heading="group.heading"
            class="border-b p-1.5 last:border-0"
          >
            <CommandItem
              @select="execute(item.id, $event.detail.originalEvent)"
              v-for="item in group.items"
              :key="item.id"
              :value="item.id"
              :data-command-id="item.id"
              class="cursor-pointer gap-3 px-3 py-2"
            >
              <component :is="item.icon" />
              <span
                >{{ item.label.slice(0, item.start)
                }}<strong class="text-primary">{{
                  item.label.slice(item.start, item.end)
                }}</strong>{{ item.label.slice(item.end) }}</span
              >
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
            </CommandItem>
          </CommandGroup>
        </CommandList>
        <div
          class="flex flex-wrap items-center gap-2 border-t px-3 py-2 text-xs text-muted-foreground"
        >
          <span
            v-if="hasError"
            role="alert"
            class="text-destructive"
            >{{ requestError || i18n.t('errors.actionFailed') }}</span
          >
          <template v-else
            ><Kbd>↑ ↓</Kbd>{{ i18n.t('commandPalette.select') }}<Kbd>↵</Kbd
            >{{ i18n.t('commandPalette.run') }}
            <span class="ms-auto tabular-nums">{{
              i18n.t('commandPalette.available', [String(palette.total)])
            }}</span></template
          >
        </div>
      </Command>
    </DialogContent>
  </Dialog>
</template>
