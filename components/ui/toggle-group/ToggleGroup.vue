<script lang="ts" setup>
import { ToggleGroupRoot } from 'reka-ui'
import { cn } from '~/lib/utils'
import type { HTMLAttributes, VNode } from 'vue'

const props = defineProps<{
  /**
   * Layout of the text or icon choices in this group.
   */
  class?: HTMLAttributes['class']
}>()

defineSlots<{
  default: () => VNode[]
}>()

/**
 * Single selection retained when the current item is activated again.
 */
const selection = defineModel<string>({ required: true })

/**
 * Reka emits undefined when the active item is pressed again.
 *
 * @param next - Selection reported by the single-choice group.
 */
function selectItem(next: unknown) {
  if (typeof next === 'string' && next) {
    selection.value = next
  }
}
</script>

<template>
  <ToggleGroupRoot
    @update:model-value="selectItem"
    :model-value="selection"
    :class="cn('flex items-center gap-1 rounded-lg bg-muted p-1', props.class)"
    type="single"
    orientation="horizontal"
    data-slot="toggle-group"
  >
    <slot />
  </ToggleGroupRoot>
</template>
