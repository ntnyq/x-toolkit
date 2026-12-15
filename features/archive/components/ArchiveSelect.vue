<script lang="ts" setup generic="T extends string">
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import type { VNode } from 'vue'

defineProps<{
  /**
   * Ordered choices with stable model values and localized display text.
   */
  options: { value: T; label: string }[]
  /**
   * Accessible name for the selector trigger.
   */
  label: string
}>()

defineOptions({ inheritAttrs: false })

defineSlots<{
  default?: () => VNode[]
}>()

/**
 * Selected option value shared with the parent.
 */
const value = defineModel<T>({ required: true })
</script>

<template>
  <Select v-model="value"
    ><SelectTrigger
      :aria-label="label"
      v-bind="$attrs"
      ><slot /><SelectValue /></SelectTrigger
    ><SelectContent
      ><SelectItem
        v-for="item in options"
        :key="item.value"
        :value="item.value"
        >{{ item.label }}</SelectItem
      ></SelectContent
    ></Select
  >
</template>
