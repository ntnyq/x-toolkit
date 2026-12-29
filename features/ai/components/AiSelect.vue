<script lang="ts" setup generic="T extends string | number">
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'

/**
 * One choice in a preference list or an add-only picker.
 */
interface Choice {
  /**
   * Stored value, including an empty string for automatic selection.
   */
  value: T
  /**
   * Localized text for the trigger and menu.
   */
  label: string
  /**
   * Heading shown before the first item of a group.
   */
  group?: string
  /**
   * Keep unavailable choices visible without allowing selection.
   */
  disabled?: boolean
}

/**
 * The trigger stays labelled even when the selected item is filtered out.
 */
const props = defineProps<{
  /**
   * Accessible field name.
   */
  label: string
  /**
   * Ordered choices from the current settings draft.
   */
  options: Choice[]
  /**
   * Prompt for pickers that append a value and reset after selection.
   */
  placeholder?: string
}>()

defineOptions({ inheritAttrs: false })

/**
 * Keep the original numeric or string type when mapping back from Reka.
 */
const model = defineModel<T>()

/**
 * Use one-based keys because Reka reserves an empty string for clearing.
 */
const selection = computed(
  () => props.options.findIndex(item => item.value === model.value) + 1,
)

/**
 * Resolve the selected key against the currently visible choices.
 * @param key - One-based option index supplied by the select.
 */
function selectOption(key: unknown) {
  const item = typeof key === 'number' && props.options[key - 1]

  if (item && !item.disabled) {
    model.value = item.value
  }
}
</script>

<template>
  <Select
    @update:model-value="selectOption"
    :model-value="selection"
  >
    <SelectTrigger
      v-bind="$attrs"
      :aria-label="label"
    >
      <!-- Read the live label even when the automatic model changes without a value change. -->
      <SelectValue>{{
        options[selection - 1]?.label ?? placeholder ?? model
      }}</SelectValue>
    </SelectTrigger>
    <SelectContent>
      <template
        v-for="(item, index) in options"
        :key="item.value"
      >
        <div
          v-if="item.group && item.group !== options[index - 1]?.group"
          class="px-2 py-1 text-xs font-medium text-muted-foreground"
        >
          {{ item.group }}
        </div>
        <SelectItem
          :value="index + 1"
          :disabled="item.disabled"
          class="break-all"
          >{{ item.label }}</SelectItem
        >
      </template>
    </SelectContent>
  </Select>
</template>
