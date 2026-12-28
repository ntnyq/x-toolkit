<script lang="ts" setup>
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'

defineProps<{
  /**
   * Accessible purpose of this selector.
   */
  label: string
  /**
   * Nonempty option IDs mapped to localized labels.
   */
  options: Record<string, string>
}>()

/**
 * Selected identifier shared with the parent.
 */
const value = defineModel<string>({ required: true })
</script>

<template>
  <Select v-model="value"
    ><SelectTrigger
      :aria-label="label"
      class="max-w-full"
      ><SelectValue /></SelectTrigger
    ><SelectContent
      ><SelectItem
        v-for="(name, id) in options"
        :key="id"
        :value="id"
        >{{ name }}</SelectItem
      ></SelectContent
    ></Select
  >
</template>
