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
  <thead
    :class="cn('[&_tr]:border-b', props.class)"
    data-slot="table-header"
  >
    <slot />
  </thead>
</template>
