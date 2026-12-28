<script lang="ts" setup>
import { unrefElement, useEventListener } from '@vueuse/core'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import BookmarkButton from '~/features/bookmarks/BookmarkButton.vue'
import { isBookmarkPath } from '~/features/bookmarks/routes'
import { useFloatingLauncher } from './useFloatingLauncher'
import type { VNode } from 'vue'

defineProps<{
  /**
   * Whether the associated download panel is expanded.
   */
  isOpen: boolean
  /**
   * Accessible identifier of the associated panel.
   */
  panelId: string
}>()

const emit = defineEmits<{
  toggle: []
}>()

defineSlots<{
  default: () => VNode[]
}>()

useEventListener(window, 'wxt:locationchange', onLocationChange)

/**
 * Launcher component and its native pointer capture target.
 */
const buttonRef = useTemplateRef('buttonRef')

/**
 * Only the all-bookmarks routes receive a direct shortcut beside the launcher.
 */
const pagePath = shallowRef(location.pathname)

/**
 * Dragging requires the actual button for geometry and pointer capture.
 */
const buttonElement = computed(() => {
  const element = unrefElement(buttonRef)

  return element instanceof HTMLButtonElement ? element : null
})

const {
  isDragging,
  buttonStyle,
  panelStyle,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  shouldToggle,
} = useFloatingLauncher(buttonElement)

/**
 * Follow X client navigation without leaving a shortcut on a folder page.
 */
function onLocationChange() {
  pagePath.value = location.pathname
}

defineExpose({
  focus() {
    buttonElement.value?.focus({ preventScroll: true })
  },
})
</script>

<template>
  <div
    v-if="isOpen"
    :style="panelStyle"
    class="pointer-events-auto fixed"
  >
    <slot />
  </div>
  <BookmarkButton
    v-if="!isOpen && isBookmarkPath(pagePath)"
    :style="buttonStyle"
    :class="
      Number.parseFloat(buttonStyle.top) > 54
        ? '-translate-y-12'
        : 'translate-y-12'
    "
    class="pointer-events-auto fixed rounded-full border bg-background text-foreground shadow-sm"
  />
  <HintTooltip
    :text="isOpen ? i18n.t('panel.close') : i18n.t('download.videos')"
    ><Button
      @click.stop="shouldToggle($event) && emit('toggle')"
      @pointerdown.stop="onPointerDown"
      @pointermove.stop="onPointerMove"
      @pointerup.stop="onPointerUp"
      @pointercancel.stop="onPointerCancel"
      @lostpointercapture="onPointerCancel"
      @dragstart.prevent
      ref="buttonRef"
      :aria-label="isOpen ? i18n.t('panel.close') : i18n.t('download.videos')"
      :aria-expanded="isOpen"
      :aria-controls="panelId"
      :style="buttonStyle"
      :class="
        isDragging
          ? 'cursor-grabbing transition-none'
          : 'cursor-grab transition-[left,top,background-color] duration-200 ease-out motion-reduce:transition-none'
      "
      variant="outline"
      size="icon"
      class="xtk-panel-shadow pointer-events-auto fixed touch-none select-none rounded-full p-0 text-foreground shadow-none"
    >
      <UiIcon
        :name="isOpen ? 'close' : 'download'"
        class="size-5"
      /> </Button
  ></HintTooltip>
</template>
