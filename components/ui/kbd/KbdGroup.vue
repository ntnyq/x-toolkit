<script lang="ts" setup>
import { cn } from '~/lib/utils'
import type { HTMLAttributes } from 'vue'

const props = defineProps<{
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <kbd
    :class="cn('inline-flex items-center gap-1', props.class)"
    data-slot="kbd-group"
  >
    <slot />
  </kbd>
</template>
