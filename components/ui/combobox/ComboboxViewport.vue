<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { ComboboxViewport, useForwardProps } from 'reka-ui'
import { cn } from '~/lib/utils'
import type { ComboboxViewportProps } from 'reka-ui'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<
  ComboboxViewportProps & { class?: HTMLAttributes['class'] }
>()

defineSlots<{
  default: () => VNode[]
}>()

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardProps(delegatedProps)
</script>

<template>
  <ComboboxViewport
    v-bind="forwarded"
    :class="
      cn(
        'max-h-[min(18rem,calc(var(--reka-combobox-content-available-height)-2.5rem))] scroll-py-1 overflow-x-hidden overflow-y-auto',
        props.class,
      )
    "
    data-slot="combobox-viewport"
  >
    <slot />
  </ComboboxViewport>
</template>
