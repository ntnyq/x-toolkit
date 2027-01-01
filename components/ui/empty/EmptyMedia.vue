<script lang="ts" setup>
import { cn } from '~/lib/utils'
import { emptyMediaVariants } from './variants'
import type { HTMLAttributes } from 'vue'
import type { EmptyMediaVariants } from './variants'

const props = defineProps<{
  class?: HTMLAttributes['class']
  variant?: EmptyMediaVariants['variant']
}>()
</script>

<template>
  <div
    :data-variant="variant"
    :class="cn(emptyMediaVariants({ variant }), props.class)"
    data-slot="empty-icon"
  >
    <slot />
  </div>
</template>
