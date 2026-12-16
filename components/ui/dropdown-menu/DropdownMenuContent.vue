<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  injectDropdownMenuRootContext,
  useForwardPropsEmits,
} from 'reka-ui'
import { useOverlayPortal } from '~/composables/useOverlayPortal'
import { cn } from '~/lib/utils'
import type {
  DropdownMenuContentEmits,
  DropdownMenuContentProps,
} from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const props = withDefaults(
  defineProps<DropdownMenuContentProps & { class?: HTMLAttributes['class'] }>(),
  {
    sideOffset: 4,
  },
)

const emit = defineEmits<DropdownMenuContentEmits>()

defineOptions({
  inheritAttrs: false,
})

/**
 * Keep the overlay and its Escape handler inside the owning extension surface.
 */
const { portal, handleEscape } = useOverlayPortal({
  onOpenChange: injectDropdownMenuRootContext().onOpenChange,
  onEscapeKeyDown: event => emit('escapeKeyDown', event),
})

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)
</script>

<template>
  <DropdownMenuPortal v-bind="portal">
    <DropdownMenuContent
      @keydown.esc.stop="handleEscape"
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'pointer-events-auto bg-popover text-popover-foreground motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 max-h-(--reka-dropdown-menu-content-available-height) min-w-[8rem] origin-(--reka-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-md',
          props.class,
        )
      "
      data-slot="dropdown-menu-content"
    >
      <slot />
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>
