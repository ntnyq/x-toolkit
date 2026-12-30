<script lang="ts" setup>
import { unrefElement } from '@vueuse/core'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { useFloatingLauncher } from './useFloatingLauncher'
import type { VNode } from 'vue'

defineProps<{
  /**
   * Whether the associated panel is expanded.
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

/**
 * Launcher component and its native pointer capture target.
 */
const buttonRef = useTemplateRef('buttonRef')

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
  <HintTooltip :text="isOpen ? i18n.t('panel.close') : i18n.t('extension.name')"
    ><Button
      @click.stop="shouldToggle($event) && emit('toggle')"
      @pointerdown.stop="onPointerDown"
      @pointermove.stop="onPointerMove"
      @pointerup.stop="onPointerUp"
      @pointercancel.stop="onPointerCancel"
      @lostpointercapture="onPointerCancel"
      @dragstart.prevent
      ref="buttonRef"
      :aria-label="isOpen ? i18n.t('panel.close') : i18n.t('extension.name')"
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
      class="launcher pointer-events-auto fixed touch-none select-none rounded-2xl p-0 text-foreground shadow-none"
    >
      <UiIcon
        v-if="isOpen"
        name="close"
        class="size-7"
      />
      <span
        v-else
        aria-hidden="true"
        class="launcher-mark pointer-events-none size-8 bg-current"
      /> </Button
  ></HintTooltip>
</template>

<style scoped>
.launcher {
  border-color: color-mix(
    in srgb,
    var(--xtk-control-line, var(--xtk-default-control-line)),
    currentColor 22%
  );
  box-shadow: var(
    --xtk-shadow,
    0 0 15px rgb(101 119 134 / 20%),
    0 0 3px 1px rgb(101 119 134 / 15%)
  );
}

.launcher-mark {
  mask: url('../../assets/images/toolkit-mark.svg?inline') center / contain
    no-repeat;
}
</style>
