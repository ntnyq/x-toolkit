<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { READER_CHOICES, READER_TOGGLES } from './settings'
import type { useReadingPreferences } from '~/features/preferences/composables/useReadingPreferences'

/**
 * Use the parent subscription in both options and the reader.
 */
const props = defineProps<{
  /**
   * Validated preferences with a local storage writer.
   */
  settings: ReturnType<typeof useReadingPreferences>
}>()

/**
 * Reflect layout changes from any open extension surface.
 */
const layout = computed(() => props.settings.preferences.value.layout)

/**
 * Change one layout field while preserving all other preferences.
 * @param key - Schema field.
 * @param value - New preset or visibility.
 */
function update(
  key: keyof typeof layout.value,
  value: string | number | boolean,
) {
  props.settings.save('layout', { ...layout.value, [key]: value })
}

/**
 * Localize names and append units to size and spacing presets.
 * @param key - Layout dimension.
 * @param value - Available preset.
 * @returns Label for the preset button.
 */
function formatChoice(
  key: keyof typeof READER_CHOICES,
  value: (typeof READER_CHOICES)[keyof typeof READER_CHOICES][number],
) {
  if (typeof value === 'string') {
    return i18n.t(`reader.${value}`)
  }

  const unit =
    key === 'width' || key === 'size' ? 'px' : key === 'gap' ? 'em' : ''

  return value + unit
}
</script>

<template>
  <div class="grid gap-4 text-sm">
    <div
      v-for="(values, key) in READER_CHOICES"
      :key
      class="flex flex-wrap items-center gap-2"
    >
      <span class="min-w-24">{{ i18n.t(`reader.${key}`) }}</span>
      <Button
        @click="update(key, value)"
        v-for="value in values"
        :key="value"
        :variant="layout[key] === value ? 'default' : 'outline'"
        :aria-pressed="layout[key] === value"
        size="sm"
        >{{ formatChoice(key, value) }}</Button
      >
    </div>
    <Label
      v-for="key in READER_TOGGLES"
      :key
      class="flex items-center justify-between gap-2"
      >{{ i18n.t(`reader.${key}`)
      }}<Switch
        @update:model-value="update(key, $event)"
        :model-value="layout[key]"
    /></Label>
  </div>
</template>
