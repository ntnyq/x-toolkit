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
  <table
    :class="cn('w-full caption-bottom text-sm', props.class)"
    data-slot="table"
  >
    <slot />
  </table>
</template>
