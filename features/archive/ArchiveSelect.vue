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
  options: { value: T; label: string }[]
  label: string
}>()

defineOptions({ inheritAttrs: false })

defineSlots<{
  default?: () => VNode[]
}>()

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
