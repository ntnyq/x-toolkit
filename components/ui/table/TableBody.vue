<script lang="ts" setup>
import { cn } from '~/lib/utils'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<{
  class?: HTMLAttributes['class']
}>()

defineSlots<{
  default: () => VNode[]
}>()
</script>

<template>
  <tbody
    :class="cn('[&_tr:last-child]:border-0', props.class)"
    data-slot="table-body"
  >
    <slot />
  </tbody>
</template>
