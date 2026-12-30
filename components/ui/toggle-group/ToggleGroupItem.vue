<script lang="ts" setup>
import { ToggleGroupItem } from 'reka-ui'
import { cn } from '../../../lib/utils'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<{
  /**
   * Unique selection key for this group.
   */
  value: string | number
  /**
   * Layout overrides for text or icon choices.
   */
  class?: HTMLAttributes['class']
}>()

defineSlots<{
  default: () => VNode[]
}>()
</script>

<template>
  <ToggleGroupItem
    :value
    :class="
      cn(
        'inline-flex min-h-7 min-w-0 items-center justify-center rounded-md px-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs [&_svg]:pointer-events-none [&_svg]:size-4',
        props.class,
      )
    "
    data-slot="toggle-group-item"
  >
    <slot />
  </ToggleGroupItem>
</template>
