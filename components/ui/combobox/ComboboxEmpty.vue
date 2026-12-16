<script lang="ts" setup>
import { reactiveOmit } from '@vueuse/core'
import { ComboboxEmpty } from 'reka-ui'
import { cn } from '~/lib/utils'
import type { ComboboxEmptyProps } from 'reka-ui'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<
  ComboboxEmptyProps & { class?: HTMLAttributes['class'] }
>()

defineSlots<{
  default: () => VNode[]
}>()

const delegatedProps = reactiveOmit(props, 'class')
</script>

<template>
  <ComboboxEmpty
    v-bind="delegatedProps"
    :class="cn('py-6 text-center text-sm', props.class)"
    data-slot="combobox-empty"
  >
    <slot />
  </ComboboxEmpty>
</template>
