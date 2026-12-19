<script lang="ts" setup>
import {
  CalendarDays,
  Layers,
  MousePointerClick,
  SlidersHorizontal,
} from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { formatDay } from '../utils/filters'
import type { Filters } from '~/schemas/browsing-history/model'

/**
 * Applied timeline filters shared with the parent view.
 */
const filters = defineModel<Filters>({ required: true })

/**
 * Switches to the filter dialog below the desktop toolbar breakpoint.
 */
const narrow = useMediaQuery('(max-width: 699px)')

/**
 * Whether the narrow-screen filter dialog is open.
 */
const open = shallowRef(false)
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
const draft = ref<Filters>({ query: '', kind: '', behavior: '' })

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
const valid = computed(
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
      ['photo', t('archive.photo')],
      ['video', t('archive.video')],
      ['animated_gif', t('archive.animated_gif')],
      ['replay', t('archive.replay')],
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
 * @param event - Input from the search field.
 */
function updateQuery(event: Event) {
  if (event.target instanceof HTMLInputElement) {
    filters.value = { ...filters.value, query: event.target.value }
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
  if (valid.value) {
    filters.value = { ...draft.value, query: filters.value.query }
  }

  open.value = false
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
 */
function choose(key: 'period' | 'kind' | 'behavior', event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) {
    return
  }

  const value = event.target.value

  if (key === 'period') {
    setPeriod(value)
  } else {
    Object.assign(draft.value, { [key]: value })
  }

  if (!narrow.value) {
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
watch(open, show => {
  if (show || narrow.value) {
    draft.value = { ...filters.value }
    period.value = savedPeriod.value
  }
})
</script>

<template>
  <div class="flex flex-wrap gap-2.5 bg-background py-3">
    <label
      class="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg bg-control px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring"
    >
      <UiIcon name="search" /><input
        @input="updateQuery"
        :value="filters.query"
        :placeholder="t('browsingHistory.search')"
        :aria-label="t('browsingHistory.search')"
        type="search"
        maxlength="500"
        autocomplete="off"
        class="min-w-0 flex-1 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
      />
    </label>
    <Button
      @click="open = true"
      v-if="narrow"
      variant="outline"
      class="h-10"
      ><SlidersHorizontal />{{ t('browsingHistory.filters') }}
      {{ count || '' }}</Button
    >
    <component
      @update:open="open = $event"
      :is="narrow ? Dialog : 'div'"
      :open
      class="contents"
    >
      <component
        :is="narrow ? DialogContent : 'div'"
        :class="narrow ? 'rounded-2xl' : 'contents'"
      >
        <template v-if="narrow"
          ><DialogTitle>{{ t('browsingHistory.filters') }}</DialogTitle
          ><DialogDescription class="sr-only">{{
            t('browsingHistory.search')
          }}</DialogDescription></template
        >
        <label
          v-for="item in choices"
          :key="item.key"
          :class="
            (item.key === 'period' ? period : draft[item.key]) && 'bg-secondary'
          "
          class="flex h-10 items-center gap-2 rounded-lg border border-input px-3 text-[13px] font-medium focus-within:ring-2 focus-within:ring-ring"
        >
          <component
            :is="item.icon"
            class="size-4 shrink-0"
          />
          <select
            @change="choose(item.key, $event)"
            :aria-label="item.items[0][1]"
            :value="item.key === 'period' ? period : draft[item.key]"
            class="min-w-0 flex-1 cursor-pointer bg-transparent outline-none min-[700px]:max-w-28"
          >
            <option
              v-for="[value, label] in item.items"
              :key="value"
              :value
              class="bg-background"
            >
              {{ label }}
            </option>
          </select>
        </label>
        <div
          v-if="period === 'custom'"
          class="flex w-full flex-wrap items-center justify-end gap-2 text-sm"
        >
          <label
            >{{ t('archive.from') }}
            <input
              @change="!narrow && apply()"
              v-model="draft.from"
              :max="draft.to"
              type="date"
              class="rounded-md border p-2"
          /></label>
          <label
            >{{ t('archive.to') }}
            <input
              @change="!narrow && apply()"
              v-model="draft.to"
              :min="draft.from"
              type="date"
              class="rounded-md border p-2"
          /></label>
        </div>
        <div
          v-if="narrow"
          class="flex flex-wrap justify-end gap-2"
        >
          <Button
            @click="reset"
            variant="ghost"
            >{{ t('archive.clear') }}</Button
          >
          <Button
            @click="apply"
            :disabled="!valid"
            >{{ t('browsingHistory.apply') }}</Button
          >
        </div>
      </component>
    </component>
  </div>
</template>
