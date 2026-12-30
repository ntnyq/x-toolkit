<script lang="ts" setup>
import { i18n } from '#i18n'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import type { BrowsingHistoryPreferences } from '~/schemas/browsing-history/model'

defineProps<{
  /**
   * Account preferences or the uncommitted first-use draft.
   */
  preferences: BrowsingHistoryPreferences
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
  change: [settings: Partial<BrowsingHistoryPreferences>]
}>()

/**
 * Translation lookup for this view.
 */
const { t } = i18n
/**
 * Supported retention periods in calendar days.
 */
const PERIODS_DAYS = [7, 30, 90] as const
/**
 * Optional collection settings presented before and after consent.
 */
const FIELDS = [
  { key: 'excerpts', help: 'excerptHelp' },
  { key: 'playback', help: 'playHelp' },
] as const

/**
 * Reports only supported calendar-day values.
 * @param value - Numeric retention period selected for the account.
 */
function changeDays(value: unknown) {
  const days = PERIODS_DAYS.find(item => item === value)

  if (days) {
    emit('change', { days })
  }
}
</script>

<template>
  <Label
    v-for="field in FIELDS"
    :key="field.key"
    class="flex items-center justify-between gap-4 border-b py-5 text-sm font-medium"
  >
    <span
      >{{ t(`browsingHistory.${field.key}`)
      }}<span
        class="mt-1 block text-xs/relaxed font-normal text-muted-foreground"
        >{{ t(`browsingHistory.${field.help}`) }}</span
      ></span
    >
    <Switch
      @update:model-value="emit('change', { [field.key]: $event })"
      :model-value="preferences[field.key]"
      :disabled
    />
  </Label>
  <Label
    class="flex flex-wrap items-center justify-between gap-4 border-b py-4 text-sm font-medium"
    >{{ t('browsingHistory.retention') }}
    <Select
      @update:model-value="changeDays"
      :model-value="preferences.days"
      :disabled
    >
      <SelectTrigger
        :aria-label="t('browsingHistory.retention')"
        class="h-10 w-auto min-w-32"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem
          v-for="days in PERIODS_DAYS"
          :key="days"
          :value="days"
        >
          {{ t('browsingHistory.days', [days]) }}
        </SelectItem>
      </SelectContent>
    </Select></Label
  >
</template>
