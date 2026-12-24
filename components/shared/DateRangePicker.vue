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
const props = defineProps<{
  /**
   * First day in ISO format, empty before selection.
   */
  from?: string
  /**
   * Last day in ISO format, empty before selection.
   */
  to?: string
}>()

/**
 * Publish both endpoints together so a partial selection never changes a query.
 */
const emit = defineEmits<{
  select: [from: string, to: string]
}>()

/**
 * Closing the popover discards an incomplete range.
 */
const open = shallowRef(false)

/**
 * Initialize each calendar from the last applied range.
 */
const initialRange = computed(() => ({
  start: props.from ? parseDate(props.from) : undefined,
  end: props.to ? parseDate(props.to) : undefined,
}))

/**
 * Commit a complete range in the caller's calendar.
 * @param range - Ordered days supplied by the calendar.
 */
function selectRange(range: DateRange) {
  if (range.start && range.end) {
    emit('select', range.start.toString(), range.end.toString())
    open.value = false
  }
}
</script>

<template>
  <Popover v-model:open="open">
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
      <RangeCalendar
        @update:model-value="selectRange"
        :default-value="initialRange"
        :locale="i18n.t('extension.language')"
        initial-focus
      />
    </PopoverContent>
  </Popover>
</template>
