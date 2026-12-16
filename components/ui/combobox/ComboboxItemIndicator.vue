<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { ComboboxItemIndicator, useForwardProps } from 'reka-ui'
import { cn } from '~/lib/utils'
import type { ComboboxItemIndicatorProps } from 'reka-ui'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<
  ComboboxItemIndicatorProps & { class?: HTMLAttributes['class'] }
>()

defineSlots<{
  default: () => VNode[]
}>()

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardProps(delegatedProps)
</script>

<template>
  <ComboboxItemIndicator
    v-bind="forwarded"
    :class="cn('ml-auto', props.class)"
    data-slot="combobox-item-indicator"
  >
    <slot />
  </ComboboxItemIndicator>
</template>
