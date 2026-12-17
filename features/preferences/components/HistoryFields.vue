<script lang="ts" setup>
import { i18n } from '#i18n'
import { Switch } from '~/components/ui/switch'
import type { Preferences } from '~/schemas/browsing-history/model'

defineProps<{
  /**
   * Account preferences or the uncommitted first-use draft.
   */
  preferences: Preferences
  /**
   * Whether the parent currently prevents edits.
   * @default false
   */
  disabled?: boolean
}>()

/**
 * Reports only the fields changed by the user.
 */
const emit = defineEmits<{
  change: [settings: Partial<Preferences>]
}>()

/**
 * Translation lookup for this view.
 */
const { t } = i18n
/**
 * Supported retention periods in calendar days.
 */
const periods = [7, 30, 90] as const
/**
 * Optional collection settings presented before and after consent.
 */
const fields = [
  { key: 'excerpts', help: 'excerptHelp' },
  { key: 'playback', help: 'playHelp' },
] as const

/**
 * Accepts only supported retention periods from the native select.
 */
function changeDays(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) {
    return
  }

  const selected = Number(event.target.value)
  const days = periods.find(item => item === selected)

  if (days) {
    emit('change', { days })
  }
}
</script>

<template>
  <label
    v-for="field in fields"
    :key="field.key"
    class="flex items-center justify-between gap-4 border-b py-5 text-sm font-medium"
  >
    <span
      >{{ t(`browsingHistory.${field.key}`)
      }}<span
        class="mt-1 block text-xs font-normal leading-relaxed text-muted-foreground"
        >{{ t(`browsingHistory.${field.help}`) }}</span
      ></span
    >
    <Switch
      @update:model-value="emit('change', { [field.key]: $event })"
      :model-value="preferences[field.key]"
      :disabled
    />
  </label>
  <label
    class="flex flex-wrap items-center justify-between gap-4 border-b py-4 text-sm font-medium"
    >{{ t('browsingHistory.retention') }}
    <select
      @change="changeDays"
      :value="preferences.days"
      :disabled
      class="h-10 min-w-32 rounded-lg border border-input bg-background px-3 text-sm"
    >
      <option
        v-for="days in periods"
        :key="days"
        :value="days"
      >
        {{ t('browsingHistory.days', [days]) }}
      </option>
    </select></label
  >
</template>
