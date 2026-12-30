<script lang="ts" setup>
import {
  useElementBounding,
  useEventListener,
  useWindowSize,
} from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { useTheme } from '~/composables/useTheme'
import { usePageTheme } from '~/entrypoints/content/usePageTheme'
import { MEME_MESSAGES } from '../constants/messages'
import { PickerPageSchema } from '../messages'
import { attach, resolveAttachmentTarget } from '../utils/attachment'
import { readRendition } from '../utils/picker'
import { isCurrentShortcut } from '../utils/shortcut'
import PickerThumbnail from './PickerThumbnail.vue'
import type { Shortcut, Target } from '../types'

/**
 * One private suggestion list per typed keyword.
 */
const props = defineProps<{
  /**
   * Original composer binding.
   */
  target: Target
  /**
   * Text and caret captured after composition.
   */
  shortcut: Shortcut
  /**
   * The toolbar owns preview observation after this list closes.
   */
  previewSignal: AbortSignal
}>()

/**
 * Keep preview handling shared with the full picker.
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
 * Follow X's color scheme in the closed shadow root.
 */
const pageTheme = usePageTheme()
/**
 * Extension accent colors.
 */
const { themeStyle } = useTheme()
/**
 * Editor position tracks scrolling and resizes.
 */
const { left, bottom, top } = useElementBounding(props.target.editor)
/**
 * Viewport bounds for narrow reply dialogs.
 */
const { width, height } = useWindowSize()

useEventListener(window, 'keydown', navigate, true)
useEventListener(props.target.editor, 'blur', () => emit('close'))
useEventListener(document, 'selectionchange', () => {
  if (!isCurrentShortcut(props.target.editor, props.shortcut)) {
    emit('close')
  }
})

/**
 * Only fetch thumbnails for visible matches.
 */
const items = shallowRef<v.InferOutput<typeof PickerPageSchema>['items']>([])
/**
 * Selection follows vertical navigation without moving the draft caret.
 */
const active = ref(0)
/**
 * Prevent duplicate dispatch while reading a local file.
 */
const isBusy = ref(false)
/**
 * Surface a failed local read or rejected attachment.
 */
const warning = ref('')

/**
 * Keep a single row of up to four choices near the draft.
 */
const position = computed(() => ({
  left: `${Math.max(8, Math.min(left.value, width.value - 344))}px`,
  top: `${Math.max(8, Math.min(height.value - 164, bottom.value + 164 > height.value ? top.value - 164 : bottom.value + 4))}px`,
}))

/**
 * Cancel stale searches and file reads on dismissal.
 */
const controller = new AbortController()

/**
 * Coalesce rapid typing before querying local IndexedDB.
 */
const timer = setTimeout(async () => {
  try {
    const page = v.parse(
      PickerPageSchema,
      await browser.runtime.sendMessage({
        type: MEME_MESSAGES.list,
        query: props.shortcut.token.slice(1),
        group: null,
        offset: 0,
      }),
    )

    if (!controller.signal.aborted) {
      items.value = page.items.slice(0, 4)

      if (!items.value.length) {
        emit('close')
      }
    }
  } catch {
    if (!controller.signal.aborted) {
      emit('close')
    }
  }
}, 60)

/**
 * Read the original only on deliberate activation of a visible result.
 * @param event - Trusted keyboard or button interaction.
 * @param index - Index of the requested thumbnail.
 */
async function choose(event: Event, index: number) {
  const item = items.value[index]

  if (!event.isTrusted || !item || isBusy.value) {
    return
  }

  // X can finish rendering the toolbar after the captured input event.
  // Bind once at selection and reject further changes during the file read.
  const target = resolveAttachmentTarget(props.target, true)

  if (!target) {
    warning.value = i18n.t('memes.blocked')

    return
  }

  isBusy.value = true

  try {
    const file = await readRendition(item.hash, true)

    if (controller.signal.aborted) {
      return
    }

    if (
      !document.hasFocus()
      || !isCurrentShortcut(props.target.editor, props.shortcut)
    ) {
      emit('close')

      return
    }

    const preview = attach(target, file, props.previewSignal)

    if (preview) {
      emit('dispatched', item.hash, file, preview)
    } else {
      warning.value = i18n.t('memes.blocked')
    }
  } catch {
    warning.value = i18n.t('memes.failed')
  } finally {
    isBusy.value = false
  }
}

/**
 * Leave IME confirmation, modified shortcuts and horizontal navigation to X.
 * @param event - Key pressed in the original composer.
 */
function navigate(event: KeyboardEvent) {
  if (
    !event.isTrusted
    || event.target !== props.target.editor
    || event.isComposing
    || event.key === 'Process'
    || event.altKey
    || event.ctrlKey
    || event.metaKey
    || event.shiftKey
  ) {
    return
  }

  if (
    event.key === 'Escape'
    || (items.value.length
      && !warning.value
      && ['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key))
  ) {
    event.preventDefault()
    event.stopImmediatePropagation()

    if (event.key === 'Escape') {
      emit('close')
    } else if (event.key === 'Enter') {
      if (!event.repeat) {
        choose(event, active.value)
      }
    } else {
      const count = items.value.length

      active.value =
        (active.value + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
    }
  }
}

onBeforeUnmount(() => {
  clearTimeout(timer)
  controller.abort()
})
</script>

<template>
  <div
    @mousedown.prevent
    @click.stop
    v-if="items.length"
    :data-xtk-theme="pageTheme"
    :style="[themeStyle, position]"
    class="pointer-events-auto fixed z-2147483647 w-[min(336px,94vw)] rounded-xl border bg-background p-2 font-sans text-xs text-foreground shadow-xl"
  >
    <div
      role="status"
      class="mb-1 line-clamp-2"
    >
      {{ warning || i18n.t('memes.shortcut') }} · {{ items[active]?.name }}
    </div>
    <div
      v-if="!warning"
      class="grid grid-cols-4 gap-1"
    >
      <button
        @click="choose($event, index)"
        v-for="(item, index) in items"
        :key="item.hash"
        :aria-label="item.gifFrames ? `${item.name} GIF` : item.name"
        :title="item.name"
        :aria-pressed="index === active"
        type="button"
        tabindex="-1"
        class="relative aspect-square min-w-0 cursor-pointer overflow-hidden rounded-lg border-2 border-transparent hover:bg-accent aria-pressed:border-primary"
      >
        <PickerThumbnail
          :hash="item.hash"
          :gif-frames="item.gifFrames"
        />
      </button>
    </div>
    <div class="mt-1 text-muted-foreground">{{ i18n.t('memes.upload') }}</div>
  </div>
</template>
