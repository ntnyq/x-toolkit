<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import {
  injectPopoverRootContext,
  PopoverContent,
  PopoverPortal,
  useForwardPropsEmits,
} from 'reka-ui'
import { useOverlayPortal } from '~/composables/useOverlayPortal'
import { cn } from '~/lib/utils'
import type { PopoverContentEmits, PopoverContentProps } from 'reka-ui'
import type { HTMLAttributes, VNode } from 'vue'

const props = withDefaults(
  defineProps<PopoverContentProps & { class?: HTMLAttributes['class'] }>(),
  {
    align: 'center',
    sideOffset: 4,
    collisionPadding: 8,
  },
)

const emit = defineEmits<PopoverContentEmits>()

defineOptions({
  inheritAttrs: false,
})

defineSlots<{
  default: () => VNode[]
}>()

/**
 * Keep the overlay and its Escape handler inside the owning extension surface.
 */
const { portal, handleEscape } = useOverlayPortal({
  onOpenChange: injectPopoverRootContext().onOpenChange,
  onEscapeKeyDown: event => emit('escapeKeyDown', event),
})

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)
</script>

<template>
  <PopoverPortal v-bind="portal">
    <PopoverContent
      @keydown.esc.stop="handleEscape"
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'pointer-events-auto bg-popover text-popover-foreground motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 w-72 max-w-(--reka-popover-content-available-width) rounded-md border p-4 shadow-md origin-(--reka-popover-content-transform-origin) outline-hidden',
          props.class,
        )
      "
      data-slot="popover-content"
    >
      <slot />
    </PopoverContent>
  </PopoverPortal>
</template>
