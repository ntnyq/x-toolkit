<script lang="ts" setup>
import { ArrowLeft, ArrowRight, ImagePlus, Pin, Settings, X } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import { usePageTheme } from '~/entrypoints/content/usePageTheme'
import { MAX_SEARCH_QUERY_LENGTH, PAGE_SIZE } from '../constants/limits'
import { MEME_MESSAGES } from '../constants/messages'
import { PickerPageSchema } from '../messages'
import {
  attach,
  isSameHomeEditor,
  resolveAttachmentTarget,
} from '../utils/attachment'
import { downloadMeme, importPickerImage, readRendition } from '../utils/picker'
import PickerThumbnail from './PickerThumbnail.vue'
import type { Target } from '../types'

/**
 * Immutable binding captured before the search field receives focus.
 */
const props = defineProps<{
  /**
   * One toolbar activation, never reassigned during an upload.
   */
  target: Target
  /**
   * Preview monitoring belongs to the toolbar and outlives this dialog.
   */
  previewSignal: AbortSignal
}>()

/**
 * Let the toolbar restore the original selection.
 */
const emit = defineEmits<{
  close: []
  dispatched: [
    hash: string,
    file: File,
    preview: Promise<'confirmed' | 'unknown'>,
  ]
}>()

/**
 * Follow the page theme and extension accent inside the private shadow tree.
 */
const pageTheme = usePageTheme()
/**
 * User-selected extension palette.
 */
const { themeStyle } = useTheme()

useEventListener(window, 'blur', onResume)
useEventListener(window, 'focus', onResume)
useEventListener(document, 'visibilitychange', onResume)

/**
 * A modal surface keeps X's dialog controls inert while the user searches.
 */
const surfaceRef = useTemplateRef('surfaceRef')
/**
 * Search input receives focus on open.
 */
const searchRef = useTemplateRef('searchRef')

/**
 * Hidden file chooser belongs to the picker, separate from X's upload input.
 */
const importRef = useTemplateRef('importRef')

provideOverlayTarget(surfaceRef)

/**
 * Keep the menu stable during a search or page change.
 */
const groups = shallowRef<string[]>([])
/**
 * Escape dismisses the nested group list before the native modal.
 */
const isGroupOpen = shallowRef(false)
/**
 * Last import result and digest to prioritize until the filters change.
 */
const preferred = shallowRef<string>()
/**
 * Import feedback is independent of attachment warnings.
 */
const notice = shallowRef('')
/**
 * Currently displayed metadata page.
 */
const page = shallowRef<v.InferOutput<typeof PickerPageSchema>>()
/**
 * Free text, tags or pinyin.
 */
const query = shallowRef('')
/**
 * Null selects all groups, empty string selects ungrouped items.
 */
const group = shallowRef<string | null>(null)
/**
 * First match on this page.
 */
const offset = shallowRef(0)
/**
 * Keyboard cursor in the four-column grid.
 */
const active = shallowRef(0)
/**
 * Pending dispatch prevents overlapping selections.
 */
const isBusy = shallowRef(false)
/**
 * Explain a failed read or a blocked dispatch without closing the picker.
 */
const warning = shallowRef('')
/**
 * Keep only the selected original for manual download.
 */
const fallback = shallowRef<File>()

/**
 * Reka reserves empty values. Prefix user names to avoid collisions with built-in filters.
 */
const filterValue = computed({
  get() {
    return group.value === null
      ? 'all'
      : group.value === ''
        ? 'ungrouped'
        : `group:${group.value}`
  },
  set(value: string) {
    group.value =
      value === 'all' ? null : value === 'ungrouped' ? '' : value.slice(6)
  },
})

/**
 * Ignore late replies after unmount.
 */
const controller = new AbortController()

/**
 * Limit rebinding to the first choice after a real window or tab transition.
 */
let hasResumed = false

/**
 * Remember both edges because Chrome can restore a window before the tab becomes visible.
 * @param event - Browser focus or document visibility transition.
 */
function onResume(event: Event) {
  if (
    event.isTrusted
    && (event.target === window || event.target === document)
  ) {
    hasResumed = true
  }
}

/**
 * Deliver only on explicit choice and a fresh identity check after reading.
 * @param event - Trusted click or search-field Enter.
 * @param index - Chosen result within the current page.
 */
async function choose(event: Event, index: number) {
  const item = page.value?.items[index]

  if (!event.isTrusted || !item || isBusy.value || fallback.value) {
    return
  }

  active.value = index
  isBusy.value = true
  warning.value = ''
  const { signal } = controller
  const original = props.target
  // X may fold Home on an outside pointer action even while this dialog
  // remains visible. Restore only the original, uniquely identified draft.
  const returning =
    hasResumed || (event instanceof MouseEvent && isSameHomeEditor(original))
  const { editor } = original
  const target = resolveAttachmentTarget(original, returning)

  hasResumed = false

  try {
    const file = await readRendition(item.hash, true)

    if (signal.aborted) {
      return
    }

    let binding = target

    // X can collapse Home while its tab is hidden. Release the modal focus
    // boundary and let React restore the original draft before resolving controls.
    if (
      returning
      && !original.dialog
      && !original.row
      && original.path === location.href
      && editor.isConnected
      && (original.scope.contains(editor) || isSameHomeEditor(original))
      && !document.querySelector('[role="dialog"]')
      && !editor.closest('[data-compose-post-id]')
    ) {
      surfaceRef.value?.close()
      editor.focus({ preventScroll: true })
      await new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )

      if (signal.aborted || props.previewSignal.aborted) {
        return
      }

      // Moving the same editor node during expansion can reset focus to body.
      binding =
        document.hasFocus()
        && (document.activeElement === editor
          || document.activeElement === document.body)
          ? resolveAttachmentTarget(original, true)
          : undefined
    }

    const preview = binding && attach(binding, file, props.previewSignal)

    if (!preview) {
      // Keep diagnostics independent of draft content and image metadata.
      console.warn('[X Toolkit] Attachment blocked', {
        returning,
        focused: document.hasFocus(),
        active: document.activeElement === editor,
        connected: editor.isConnected,
        scope: original.scope.contains(editor),
        home: isSameHomeEditor(original),
        toolbar: original.toolbar.isConnected,
        input: original.input.isConnected,
        resolved: Boolean(binding),
      })
      fallback.value = file
      warning.value = i18n.t('memes.blocked')

      if (surfaceRef.value && !surfaceRef.value.open) {
        surfaceRef.value.showModal()
      }

      return
    }

    // Release native modality before restoring the captured editor selection.
    surfaceRef.value?.close()
    emit('dispatched', item.hash, file, preview)
  } catch {
    warning.value = i18n.t('memes.failed')
  } finally {
    isBusy.value = false
  }
}

/**
 * Leave composition keys to the IME and never forward Enter to the X draft.
 * @param event - Native keyboard event within the search field.
 */
function navigate(event: KeyboardEvent) {
  const items = page.value?.items

  if (
    event.isComposing
    || !items?.length
    || event.altKey
    || event.ctrlKey
    || event.metaKey
  ) {
    return
  }

  const delta = new Map([
    ['ArrowLeft', -1],
    ['ArrowRight', 1],
    ['ArrowDown', 4],
    ['ArrowUp', -4],
  ]).get(event.key)

  if (delta !== undefined) {
    event.preventDefault()
    active.value = Math.max(0, Math.min(items.length - 1, active.value + delta))
    surfaceRef.value
      ?.querySelectorAll('[data-meme]')
      .item(active.value)
      ?.scrollIntoView({ block: 'nearest' })
  } else if (event.key === 'Enter') {
    event.preventDefault()
    choose(event, active.value)
  }
}

/**
 * Download the original without re-dispatching to X.
 * @param event - Direct activation of the fallback button.
 */
function download(event: MouseEvent) {
  const file = fallback.value

  if (!event.isTrusted || !file || isBusy.value) {
    return
  }

  downloadMeme(file)
}

/**
 * Keep local file selection distinct from attaching an image to the draft.
 * @param event - User activation of the visible import button.
 */
function openImport(event: MouseEvent) {
  if (event.isTrusted && !isBusy.value) {
    importRef.value?.click()
  }
}

/**
 * Reload the library after import and show the matching card without uploading it.
 * @param event - Native file selection inside the closed shadow root.
 */
async function importSelected(event: Event) {
  const input = importRef.value
  const file = input?.files?.[0]

  if (!event.isTrusted || !input || !file || isBusy.value) {
    return
  }

  input.value = ''
  isBusy.value = true
  notice.value = ''
  warning.value = ''

  try {
    const result = await importPickerImage(file)

    if (controller.signal.aborted) {
      return
    }

    if ('hash' in result) {
      query.value = ''
      group.value = null
      offset.value = 0
      preferred.value = result.hash
      active.value = 0
      notice.value = i18n.t(`memes.${result.status}`)
      searchRef.value?.inputElement?.focus({ preventScroll: true })
    } else {
      warning.value = i18n.t(`memes.${result.status}`)
    }
  } catch {
    warning.value = i18n.t('memes.failed')
  } finally {
    isBusy.value = false
  }
}

/**
 * Open the extension library without passing the draft to the background.
 * @param event - User click on settings.
 */
function manage(event: MouseEvent) {
  if (event.isTrusted) {
    // A settings tab can open before Chrome delivers the visibility event.
    hasResumed = true
    browser.runtime.sendMessage({ type: MEME_MESSAGES.manage })
  }
}

/**
 * Handle Escape once without dismissing the underlying X reply dialog.
 * @param event - Key from the active picker control.
 */
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.isComposing) {
    event.preventDefault()

    if (isGroupOpen.value) {
      event.stopPropagation()
      isGroupOpen.value = false

      return
    }

    emit('close')
  }
}

/**
 * Native dialog backdrop clicks target the dialog itself, as does its padding.
 * @param event - Pointer activation with viewport coordinates.
 */
function onBackdrop(event: MouseEvent) {
  const surface = surfaceRef.value

  if (!surface || event.target !== surface) {
    return
  }

  const { left, right, top, bottom } = surface.getBoundingClientRect()

  if (
    event.clientX < left
    || event.clientX > right
    || event.clientY < top
    || event.clientY > bottom
  ) {
    emit('close')
  }
}

watch(
  [query, group],
  () => {
    offset.value = 0
    preferred.value = undefined
    notice.value = ''
  },
  { flush: 'sync' },
)
watch(
  [query, group, offset, preferred],
  ([text, folder, start, hash], _, cleanup) => {
    let isStale = false

    page.value = undefined
    active.value = 0

    if (!fallback.value) {
      warning.value = ''
    }

    // Coalesce typing within 35 ms while showing the first page immediately.
    const timer = setTimeout(
      async () => {
        try {
          const response: unknown = await browser.runtime.sendMessage({
            type: MEME_MESSAGES.list,
            query: text,
            group: folder,
            offset: start,
            preferred: hash,
          })

          if (!isStale) {
            page.value = v.parse(PickerPageSchema, response)
            groups.value = page.value.groups
          }
        } catch {
          if (!isStale) {
            warning.value = i18n.t('memes.failed')
          }
        }
      },
      text ? 35 : 0,
    )

    cleanup(() => {
      isStale = true
      clearTimeout(timer)
    })
  },
  { immediate: true },
)

onMounted(() => {
  surfaceRef.value?.showModal()
  searchRef.value?.inputElement?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  return controller.abort()
})
</script>

<template>
  <dialog
    @cancel.prevent="emit('close')"
    @keydown.capture="onKeydown"
    @keydown.stop
    @keyup.stop
    @keypress.stop
    @pointerdown.stop
    @mousedown.stop
    @click.stop="onBackdrop"
    ref="surfaceRef"
    :aria-label="i18n.t('memes.insert')"
    :data-xtk-theme="pageTheme"
    :style="themeStyle"
    class="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,390px)] overflow-y-auto rounded-2xl border bg-background p-4 font-sans text-sm text-foreground shadow-2xl"
  >
    <div class="flex items-center gap-1 pb-3">
      <strong class="mr-auto min-w-0 text-balance leading-tight">{{
        i18n.t('memes.insert')
      }}</strong>
      <input
        @change.stop="importSelected"
        @input.stop
        ref="importRef"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
      />
      <Button
        @click="openImport"
        :disabled="isBusy || !!fallback"
        size="sm"
        variant="outline"
        ><ImagePlus />{{ i18n.t('memes.importImage') }}</Button
      >
      <Button
        @click="manage"
        :title="i18n.t('memes.title')"
        :aria-label="i18n.t('memes.title')"
        size="icon-sm"
        variant="ghost"
        ><Settings
      /></Button>
      <Button
        @click="emit('close')"
        :aria-label="i18n.t('common.dismiss')"
        size="icon-sm"
        variant="ghost"
        ><X
      /></Button>
    </div>
    <Input
      @keydown="navigate"
      v-model="query"
      ref="searchRef"
      :placeholder="i18n.t('memes.search')"
      :aria-label="i18n.t('memes.search')"
      :maxlength="MAX_SEARCH_QUERY_LENGTH"
    />
    <div class="my-2 flex items-center gap-1">
      <Select
        v-model="filterValue"
        v-model:open="isGroupOpen"
      >
        <SelectTrigger
          :aria-label="i18n.t('memes.groups')"
          class="h-8 flex-1"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{{ i18n.t('memes.all') }}</SelectItem>
          <SelectItem value="ungrouped">{{
            i18n.t('memes.ungrouped')
          }}</SelectItem>
          <SelectItem
            v-for="name in groups"
            :key="name"
            :value="`group:${name}`"
            >{{ name }}</SelectItem
          >
        </SelectContent>
      </Select>
      <Button
        @click="offset -= PAGE_SIZE"
        :disabled="!offset"
        :aria-label="i18n.t('archive.previous')"
        size="icon-sm"
        variant="ghost"
        ><ArrowLeft
      /></Button>
      <Button
        @click="offset += PAGE_SIZE"
        :disabled="!page?.more"
        :aria-label="i18n.t('archive.next')"
        size="icon-sm"
        variant="ghost"
        ><ArrowRight
      /></Button>
    </div>
    <p class="mb-2 text-xs text-muted-foreground">
      {{ i18n.t('memes.upload') }}
    </p>
    <p
      v-if="notice"
      role="status"
      class="mb-2 text-sm"
    >
      {{ notice }}
    </p>
    <p
      v-if="warning"
      role="alert"
      class="mb-2 text-sm text-destructive"
    >
      {{ warning }}
    </p>
    <Button
      @click="download"
      v-if="fallback && !isBusy"
      size="sm"
      class="mb-2"
      >{{ i18n.t('memes.manual') }}</Button
    >
    <div
      v-if="page?.items.length"
      class="grid grid-cols-4 gap-2"
    >
      <button
        @mousedown.prevent
        @click="choose($event, index)"
        v-for="(item, index) in page.items"
        :key="item.hash"
        :aria-label="item.gifFrames ? `${item.name} GIF` : item.name"
        :title="item.name"
        :disabled="isBusy || !!fallback"
        :class="
          index === active ? 'border-primary bg-muted' : 'border-transparent'
        "
        type="button"
        class="relative min-w-0 cursor-pointer rounded-lg border p-1 hover:bg-muted focus-visible:ring-2"
        data-meme
      >
        <span
          class="relative grid aspect-square grid-cols-1 grid-rows-1 overflow-hidden rounded-md"
          ><PickerThumbnail
            :hash="item.hash"
            :gif-frames="item.gifFrames"
        /></span>
        <Pin
          v-if="item.pinned"
          class="absolute right-1 top-1 size-4 rounded-full bg-background p-0.5"
        />
        <span class="block truncate text-xs">{{ item.name }}</span>
      </button>
    </div>
    <p
      v-else-if="page"
      class="py-6 text-center text-muted-foreground"
    >
      {{ i18n.t(query || group !== null ? 'memes.noMatch' : 'memes.empty') }}
    </p>
    <span
      class="sr-only"
      aria-live="polite"
      >{{ page?.items[active]?.name }}</span
    >
  </dialog>
</template>
