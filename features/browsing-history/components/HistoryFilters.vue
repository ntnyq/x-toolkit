<script lang="ts" setup>
import {
  CalendarDays,
  Layers,
  MousePointerClick,
  SlidersHorizontal,
} from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { i18n } from '#i18n'
import DateRangePicker from '~/components/shared/DateRangePicker.vue'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '~/components/ui/input-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { MEDIA_KINDS } from '~/constants/media'
import { formatDay } from '../utils/filters'
import type { VisitFilters } from '~/schemas/browsing-history/model'

/**
 * Applied timeline filters shared with the parent view.
 */
const filters = defineModel<VisitFilters>({ required: true })

/**
 * Switches to the filter dialog below the desktop toolbar breakpoint.
 */
const isNarrow = useMediaQuery('(max-width: 699px)')

/**
 * Whether the narrow-screen filter dialog is open.
 */
const isFilterDialogOpen = shallowRef(false)
/**
 * Date preset used by the current draft.
 */
const period = shallowRef('')
/**
 * Last applied preset, restored when a dialog is cancelled.
 */
const savedPeriod = shallowRef('')
/**
 * Temporary choices kept separate from the applied settings.
 */
const draft = ref<VisitFilters>({ query: '', kind: '', behavior: '' })

/**
 * Number of active date, type and behavior filters.
 */
const count = computed(
  () =>
    [filters.value.from, filters.value.kind, filters.value.behavior].filter(
      Boolean,
    ).length,
)
/**
 * Whether the inclusive custom date range can be applied.
 */
const isValid = computed(
  () =>
    period.value !== 'custom'
    || (!!draft.value.from
      && !!draft.value.to
      && draft.value.from <= draft.value.to),
)

/**
 * Translation lookup for this view.
 */
const { t } = i18n
/**
 * Date, media and activity options in toolbar order.
 */
const choices = [
  {
    key: 'period',
    icon: CalendarDays,
    items: [
      ['', t('browsingHistory.allDates')],
      ['today', t('archive.today')],
      ['yesterday', t('browsingHistory.yesterday')],
      ['7', t('browsingHistory.recent', [7])],
      ['30', t('archive.recent')],
      ['custom', t('archive.dateRange')],
    ],
  },
  {
    key: 'kind',
    icon: Layers,
    items: [
      ['', t('archive.allFormats')],
      ['text', t('browsingHistory.text')],
      [MEDIA_KINDS.photo, t('archive.photo')],
      [MEDIA_KINDS.video, t('archive.video')],
      [MEDIA_KINDS.animatedGif, t('archive.animated_gif')],
      [MEDIA_KINDS.replay, t('archive.replay')],
    ],
  },
  {
    key: 'behavior',
    icon: MousePointerClick,
    items: [
      ['', t('browsingHistory.allActions')],
      ['opened', t('browsingHistory.opened')],
      ['played', t('browsingHistory.played')],
      ['downloaded', t('browsingHistory.downloaded')],
    ],
  },
] as const

/**
 * Replaces the applied filters so the timeline reacts to each search edit.
 *
 * @param value - Search text emitted after an edit or composition.
 */
function updateQuery(value: string | number) {
  filters.value = { ...filters.value, query: String(value) }
}

/**
 * Applies both calendar days together while keeping mobile dialog edits local.
 * @param from - Inclusive first day.
 * @param to - Inclusive last day.
 */
function updateDate(from: string, to: string) {
  Object.assign(draft.value, { from, to })

  if (!isNarrow.value) {
    apply()
  }
}

/**
 * Clears the draft filters while retaining the search text.
 */
function reset() {
  setPeriod('')
  draft.value.kind = ''
  draft.value.behavior = ''
}

/**
 * Publishes a valid draft without overwriting a newer search.
 */
function apply() {
  if (isValid.value) {
    filters.value = { ...draft.value, query: filters.value.query }
  }

  isFilterDialogOpen.value = false
}

/**
 * Converts the date preset to inclusive local calendar bounds.
 */
function setPeriod(value: string) {
  period.value = value
  const offset =
    value === 'yesterday' ? -1 : value === '7' ? -6 : value === '30' ? -29 : 0

  draft.value.from = value ? formatDay(Date.now(), offset) : undefined
  draft.value.to = value
    ? formatDay(Date.now(), value === 'yesterday' ? -1 : 0)
    : undefined
}

/**
 * Applies desktop choices immediately and keeps mobile changes in the dialog.
 * @param key - Filter being edited.
 * @param selected - The Select reserves empty strings for placeholders, so all represents an inactive filter.
 */
function updateFilter(key: 'period' | 'kind' | 'behavior', selected: unknown) {
  if (typeof selected !== 'string') {
    return
  }

  const value = selected === 'all' ? '' : selected

  if (key === 'period') {
    setPeriod(value)
  } else {
    Object.assign(draft.value, { [key]: value })
  }

  if (!isNarrow.value) {
    apply()
  }
}

watch(filters, value => {
  draft.value = { ...value }

  if (!value.from) {
    period.value = ''
  }

  savedPeriod.value = period.value
})
watch(isFilterDialogOpen, show => {
  if (show || isNarrow.value) {
    draft.value = { ...filters.value }
    period.value = savedPeriod.value
  }
})
</script>

<template>
  <div class="flex flex-wrap gap-2.5 bg-background py-3">
    <InputGroup class="h-10 flex-1 rounded-lg bg-control"
      ><InputGroupAddon><UiIcon name="search" /></InputGroupAddon
      ><InputGroupInput
        @update:model-value="updateQuery"
        :model-value="filters.query"
        :placeholder="t('browsingHistory.search')"
        :aria-label="t('browsingHistory.search')"
        type="search"
        maxlength="500"
        autocomplete="off"
        class="flex-1 border-0 bg-transparent px-0 text-sm text-foreground focus-visible:ring-0"
      />
    </InputGroup>
    <Button
      @click="isFilterDialogOpen = true"
      v-if="isNarrow"
      variant="outline"
      class="h-10"
      ><SlidersHorizontal />{{ t('browsingHistory.filters') }}
      {{ count || '' }}</Button
    >
    <component
      @update:open="isFilterDialogOpen = $event"
      :is="isNarrow ? Dialog : 'div'"
      :open="isFilterDialogOpen"
      class="contents"
    >
      <component
        :is="isNarrow ? DialogContent : 'div'"
        :class="isNarrow ? 'rounded-2xl' : 'contents'"
      >
        <template v-if="isNarrow"
          ><DialogTitle>{{ t('browsingHistory.filters') }}</DialogTitle
          ><DialogDescription class="sr-only">{{
            t('browsingHistory.search')
          }}</DialogDescription></template
        >
        <Select
          @update:model-value="updateFilter(item.key, $event)"
          v-for="item in choices"
          :key="item.key"
          :model-value="
            (item.key === 'period' ? period : draft[item.key]) || 'all'
          "
        >
          <SelectTrigger
            :aria-label="item.items[0][1]"
            :class="
              (item.key === 'period' ? period : draft[item.key])
              && 'bg-secondary'
            "
            class="h-10 justify-start rounded-lg text-[13px] font-medium min-[700px]:w-auto min-[700px]:max-w-44 [&>span]:mr-auto"
          >
            <component
              :is="item.icon"
              class="size-4 shrink-0"
            />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="[value, label] in item.items"
              :key="value"
              :value="value || 'all'"
            >
              {{ label }}
            </SelectItem>
          </SelectContent>
        </Select>
        <div
          v-if="period === 'custom'"
          class="flex w-full flex-wrap items-center justify-end gap-2 text-sm"
        >
          <DateRangePicker
            @select="updateDate"
            :from="draft.from"
            :to="draft.to"
          />
        </div>
        <div
          v-if="isNarrow"
          class="flex flex-wrap justify-end gap-2"
        >
          <Button
            @click="reset"
            variant="ghost"
            >{{ t('archive.clear') }}</Button
          >
          <Button
            @click="apply"
            :disabled="!isValid"
            >{{ t('browsingHistory.apply') }}</Button
          >
        </div>
      </component>
    </component>
  </div>
</template>
