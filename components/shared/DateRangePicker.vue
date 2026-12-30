<script lang="ts" setup>
import { parseDate } from '@internationalized/date'
import { CalendarDays } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '~/components/ui/popover'
import { RangeCalendar } from '~/components/ui/range-calendar'
import type { DateRange } from 'reka-ui'

/**
 * Inclusive calendar dates without time-zone conversion.
 */
interface Props {
  /**
   * Offer one-sided filters and a reset action in the calendar.
   * @default false
   */
  allowPartial?: boolean
  /**
   * First day in ISO format, empty before selection.
   */
  from?: string
  /**
   * Last day in ISO format, empty before selection.
   */
  to?: string
}

/**
 * Applied filter values stay independent of calendar edits.
 */
const props = defineProps<Props>()

/**
 * An empty endpoint leaves that side of the query unrestricted.
 */
const emit = defineEmits<{
  select: [from: string, to: string]
}>()

/**
 * Closing the popover discards an incomplete range.
 */
const open = shallowRef(false)

/**
 * First click of a new range, available for either one-sided filter.
 */
const pendingDay = shallowRef('')

/**
 * Initialize each calendar from the last applied range.
 */
const initialRange = computed(() => ({
  start: props.from ? parseDate(props.from) : undefined,
  end: props.to ? parseDate(props.to) : undefined,
}))

/**
 * Apply inclusive ISO dates and discard the current calendar draft.
 * @param from - Lower bound, empty for an unrestricted start.
 * @param to - Upper bound, empty for an unrestricted end.
 */
function applyRange(from: string, to: string) {
  pendingDay.value = ''
  emit('select', from, to)
  open.value = false
}

/**
 * Commit a complete range in the caller's calendar.
 * @param range - Ordered days supplied by the calendar.
 */
function selectRange(range: DateRange) {
  if (range.start && range.end) {
    applyRange(range.start.toString(), range.end.toString())
  } else {
    pendingDay.value = range.start?.toString() ?? ''
  }
}
</script>

<template>
  <Popover
    @update:open="pendingDay = ''"
    v-model:open="open"
  >
    <PopoverTrigger as-child>
      <Button
        variant="outline"
        type="button"
        class="h-10 max-w-full justify-start font-normal tabular-nums"
      >
        <CalendarDays />
        <span class="sr-only">{{ i18n.t('archive.dateRange') }}</span>
        {{ from || i18n.t('archive.from') }} – {{ to || i18n.t('archive.to') }}
      </Button>
    </PopoverTrigger>
    <PopoverContent
      class="w-auto max-h-(--reka-popover-content-available-height) overflow-auto p-0"
    >
      <!-- Discard the draft even if the popover reopens during its exit animation. -->
      <RangeCalendar
        @update:model-value="selectRange"
        v-if="open"
        :default-value="initialRange"
        :default-placeholder="initialRange.start ?? initialRange.end"
        :locale="i18n.t('extension.language')"
        initial-focus
      />
      <div
        v-if="allowPartial"
        class="flex flex-wrap justify-between gap-1 px-3 pb-3"
      >
        <Button
          @click="applyRange(pendingDay || from || '', '')"
          :disabled="!pendingDay && !from"
          size="sm"
          variant="outline"
          >{{ i18n.t('archive.from') }}</Button
        >
        <Button
          @click="applyRange('', pendingDay || to || '')"
          :disabled="!pendingDay && !to"
          size="sm"
          variant="outline"
          >{{ i18n.t('archive.to') }}</Button
        >
        <Button
          @click="applyRange('', '')"
          size="sm"
          variant="ghost"
          >{{ i18n.t('archive.clear') }}</Button
        >
      </div>
    </PopoverContent>
  </Popover>
</template>
