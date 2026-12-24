<script lang="ts" setup>
import { useVModel } from '@vueuse/core'
import { cn } from '~/lib/utils'
import type { HTMLAttributes } from 'vue'

const props = defineProps<{
  /**
   * Additional textarea styling.
   */
  class?: HTMLAttributes['class']
  /**
   * Initial uncontrolled content.
   */
  defaultValue?: string | number
  /**
   * Current content supplied by the form.
   */
  modelValue?: string | number
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', payload: string | number): void
}>()

/**
 * Support controlled drafts and an optional initial textarea value.
 */
const modelValue = useVModel(props, 'modelValue', emit, {
  passive: true,
  defaultValue: props.defaultValue,
})
</script>

<template>
  <textarea
    v-model="modelValue"
    :class="
      cn(
        'border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 flex min-h-16 w-full rounded-md border bg-background px-3 py-2 text-base transition-[color,box-shadow] outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        props.class,
      )
    "
    data-slot="textarea"
  />
</template>
