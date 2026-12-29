<script lang="ts" setup>
import { useId } from 'vue'
import { Label } from '~/components/ui/label'
import type { VNode } from 'vue'

defineProps<{
  /**
   * Visible name that focuses the associated input when clicked.
   */
  label: string
}>()

defineSlots<{
  /**
   * Bind the generated ID to the editable control, including in repeated rows.
   */
  default: (props: { id: string }) => VNode[]
  /**
   * Optional field status, such as a character count.
   */
  status?: () => VNode[]
}>()

/**
 * Separate the label from the editor so double-clicks can select words.
 */
const id = useId()
</script>

<template>
  <div class="min-w-0">
    <Label
      :for="id"
      class="flex items-center justify-between gap-2 leading-normal"
    >
      {{ label }}
      <slot name="status" />
    </Label>
    <slot :id />
  </div>
</template>
