<script lang="ts" setup>
import { cn } from '~/lib/utils'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<{
  /**
   * Heading level matching the surrounding document.
   * @default 'h3'
   */
  as?: 'h1' | 'h2' | 'h3'
  /**
   * Additional classes for this card section.
   */
  class?: HTMLAttributes['class']
}>()

defineSlots<{
  default: () => VNode[]
}>()
</script>

<template>
  <component
    :is="props.as ?? 'h3'"
    :class="cn('leading-none font-semibold', props.class)"
    data-slot="card-title"
  >
    <slot />
  </component>
</template>
