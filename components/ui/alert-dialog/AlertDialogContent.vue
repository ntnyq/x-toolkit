<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import {
  AlertDialogContent,
  AlertDialogOverlay,
  AlertDialogPortal,
  injectDialogRootContext,
  useForwardPropsEmits,
} from 'reka-ui'
import { useOverlayPortal } from '~/composables/useOverlayPortal'
import { cn } from '~/lib/utils'
import type { AlertDialogContentEmits, AlertDialogContentProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'

const props = defineProps<
  AlertDialogContentProps & { class?: HTMLAttributes['class'] }
>()

const emit = defineEmits<AlertDialogContentEmits>()

defineOptions({
  inheritAttrs: false,
})

/**
 * Keep the overlay and its Escape handler inside the owning extension surface.
 */
const { portal, handleEscape } = useOverlayPortal({
  onOpenChange: injectDialogRootContext().onOpenChange,
  onEscapeKeyDown: event => emit('escapeKeyDown', event),
})

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)
</script>

<template>
  <AlertDialogPortal v-bind="portal">
    <AlertDialogOverlay
      data-slot="alert-dialog-overlay"
      class="pointer-events-auto motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/35"
    />
    <AlertDialogContent
      @keydown.esc.stop="handleEscape"
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'pointer-events-auto max-h-[calc(100vh-2rem)] overflow-y-auto bg-background motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg duration-200 sm:max-w-lg',
          props.class,
        )
      "
      data-slot="alert-dialog-content"
    >
      <slot />
    </AlertDialogContent>
  </AlertDialogPortal>
</template>
