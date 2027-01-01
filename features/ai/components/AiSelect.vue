<script lang="ts" setup generic="T extends string | number">
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import type { Component } from 'vue'

/**
 * One choice in a preference list or an add-only picker.
 */
interface Choice {
  /**
   * Stored value, including an empty string for automatic selection.
   */
  value: T
  /**
   * Full label for the selected value and assistive technology.
   */
  label: string
  /**
   * Shorter menu text when the group heading already supplies context.
   */
  menuLabel?: string
  /**
   * Decorative icon shared by the menu and the selected value.
   */
  icon?: Component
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
   * Prompt shown when no option matches the current value.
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
 * A missing choice leaves the trigger free to show its placeholder.
 */
const selected = computed(() => props.options[selection.value - 1])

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
      <SelectValue
        :class="{ 'text-muted-foreground': !selected && placeholder }"
      >
        <component
          v-if="selected?.icon"
          :is="selected.icon"
          aria-hidden="true"
          class="mr-2 inline-block size-4 align-text-bottom"
        />{{ selected?.label ?? placeholder ?? model }}
      </SelectValue>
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
          :text-value="item.menuLabel"
          :disabled="item.disabled"
          class="break-all"
        >
          <component
            v-if="item.icon"
            :is="item.icon"
            aria-hidden="true"
            class="mr-2 inline-block size-4 align-text-bottom"
          />
          <!-- Reka derives the accessible name from the item text, including the provider. -->
          <template v-if="item.menuLabel">
            <span aria-hidden="true">{{ item.menuLabel }}</span>
            <span class="sr-only">{{ item.label }}</span>
          </template>
          <template v-else>{{ item.label }}</template>
        </SelectItem>
      </template>
    </SelectContent>
  </Select>
</template>
