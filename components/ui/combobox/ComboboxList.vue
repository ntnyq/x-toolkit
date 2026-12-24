<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import {
  ComboboxContent,
  ComboboxPortal,
  injectComboboxRootContext,
  useForwardPropsEmits,
} from 'reka-ui'
import { useOverlayPortal } from '~/composables/useOverlayPortal'
import { cn } from '~/lib/utils'
import type { ComboboxContentEmits, ComboboxContentProps } from 'reka-ui'
import type { HTMLAttributes, VNode } from 'vue'

const props = withDefaults(
  defineProps<ComboboxContentProps & { class?: HTMLAttributes['class'] }>(),
  {
    position: 'popper',
    align: 'center',
    sideOffset: 4,
    collisionPadding: 8,
  },
)

const emit = defineEmits<ComboboxContentEmits>()

defineOptions({
  inheritAttrs: false,
})

defineSlots<{
  default: () => VNode[]
}>()

/**
 * Keep author search inside the active popup or shadow root.
 */
const { portal, handleEscape } = useOverlayPortal({
  onOpenChange: injectComboboxRootContext().onOpenChange,
  onEscapeKeyDown: event => emit('escapeKeyDown', event),
})

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)
</script>

<template>
  <ComboboxPortal v-bind="portal">
    <ComboboxContent
      @keydown.esc.stop="handleEscape"
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'pointer-events-auto z-50 w-(--reka-combobox-trigger-width) max-w-[calc(100vw-1rem)] rounded-md border bg-popover text-popover-foreground origin-(--reka-combobox-content-transform-origin) overflow-hidden shadow-md outline-none motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          props.class,
        )
      "
      data-slot="combobox-list"
    >
      <slot />
    </ComboboxContent>
  </ComboboxPortal>
</template>
