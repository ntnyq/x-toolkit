<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { ComboboxContent, ComboboxPortal, useForwardPropsEmits } from 'reka-ui'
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

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emit)
</script>

<template>
  <ComboboxPortal>
    <ComboboxContent
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'z-50 w-(--reka-combobox-trigger-width) max-w-[calc(100vw-1rem)] rounded-md border bg-popover text-popover-foreground origin-(--reka-combobox-content-transform-origin) overflow-hidden shadow-md outline-none motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          props.class,
        )
      "
      data-slot="combobox-list"
    >
      <slot />
    </ComboboxContent>
  </ComboboxPortal>
</template>
