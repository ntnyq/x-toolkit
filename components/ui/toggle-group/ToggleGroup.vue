<script
  lang="ts"
  setup
  generic="T extends string | number | (string | number)[] | undefined"
>
import { ToggleGroupRoot } from 'reka-ui'
import { cn } from '../../../lib/utils'
import type { HTMLAttributes, VNode } from 'vue'

/**
 * Selection behavior and layout shared by the choices.
 */
interface Props {
  /**
   * Allow clearing the active single choice by pressing it again.
   * @default false
   */
  allowDeselect?: boolean
  /**
   * Direction for arrow key navigation.
   * @default 'horizontal'
   */
  orientation?: 'horizontal' | 'vertical'
  /**
   * Use an array model when more than one choice can be active.
   * @default 'single'
   */
  type?: 'single' | 'multiple'
  /**
   * Show separate outlined buttons for settings presets.
   * @default 'default'
   */
  variant?: 'default' | 'outline'
  /**
   * Allow choices to continue on another line.
   * @default false
   */
  wrap?: boolean
  /**
   * Layout of the text or icon choices in this group.
   */
  class?: HTMLAttributes['class']
}

/**
 * Preserve the compact segmented layout for existing callers.
 */
const props = withDefaults(defineProps<Props>(), {
  variant: 'default',
  type: 'single',
  orientation: 'horizontal',
})

defineSlots<{
  default: () => VNode[]
}>()

/**
 * Controlled choice or list of choices, including numeric zero.
 */
const selection = defineModel<T>({ required: true })

/**
 * Reka emits undefined when the active item is pressed again.
 *
 * @param next - Selection reported by Reka for the configured group type.
 */
function selectItem(next: unknown) {
  if (
    props.type === 'multiple'
      ? Array.isArray(next)
      : typeof next === 'string'
        || typeof next === 'number'
        || (props.allowDeselect && next === undefined)
  ) {
    selection.value = next as T
  }
}
</script>

<template>
  <ToggleGroupRoot
    @update:model-value="selectItem"
    :model-value="selection ?? null"
    :class="
      cn(
        'flex min-w-0 items-center gap-1',
        wrap && 'flex-wrap',
        orientation === 'vertical' && 'flex-col',
        variant === 'outline'
          ? '*:min-h-8 *:border *:border-input *:px-3 *:text-sm *:text-foreground *:hover:bg-accent *:aria-pressed:bg-primary *:aria-pressed:text-primary-foreground'
          : 'rounded-lg bg-muted p-1',
        props.class,
      )
    "
    :type
    :orientation
    data-slot="toggle-group"
  >
    <slot />
  </ToggleGroupRoot>
</template>
