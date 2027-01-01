<script lang="ts" setup>
import { i18n } from '#i18n'
import DateRangePicker from '~/components/shared/DateRangePicker.vue'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Label } from '~/components/ui/label'
import { KINDS, STATES } from '../constants'
import Choice from './Choice.vue'
import type { Group } from '~/schemas/bookmarks/model'
import type { BookmarkFilters } from '../types'

defineProps<{
  /**
   * Number of posts in the current action.
   */
  count: number
  /**
   * Groups in account order.
   */
  groups: Group[]
  /**
   * Current library constraints.
   */
  filters: BookmarkFilters
}>()

const emit = defineEmits<{
  state: [value: string]
  toggle: [key: 'kinds' | 'groups', value: string]
  range: [from: string, to: string]
  edit: [group?: Group]
  reset: []
  close: []
  date: [value: string]
  all: [value: boolean]
}>()

/**
 * Forward both calendar bounds as one filter change.
 * @param from - Inclusive lower date or an empty string.
 * @param to - Inclusive upper date or an empty string.
 */
function selectRange(from: string, to: string) {
  emit('range', from, to)
}
</script>

<template>
  <Choice
    @update:model-value="emit('state', $event)"
    :model-value="filters.state || 'all'"
    :options="
      Object.fromEntries(STATES.map(s => [s, i18n.t(`bookmarks.${s}`)]))
    "
    :label="i18n.t('bookmarks.filter')"
  />
  <div class="flex flex-wrap gap-3">
    <Label
      v-for="kind in KINDS"
      :key="kind"
      class="flex items-center gap-2"
      ><Checkbox
        @update:model-value="emit('toggle', 'kinds', kind)"
        :model-value="filters.kinds.includes(kind)"
      />{{
        kind === 'text' || kind === 'link'
          ? i18n.t(`bookmarks.${kind}`)
          : i18n.t(`archive.${kind}`)
      }}</Label
    >
  </div>
  <Choice
    @update:model-value="emit('date', $event)"
    :model-value="filters.date"
    :label="i18n.t('browsingHistory.allDates')"
    :options="{
      first: i18n.t('bookmarks.collected'),
      published: i18n.t('bookmarks.published'),
    }"
  />
  <DateRangePicker
    @select="selectRange"
    :from="filters.from"
    :to="filters.to"
    allow-partial
  />
  <Label class="flex items-center gap-2"
    ><Checkbox
      @update:model-value="emit('all', !!$event)"
      :model-value="filters.allGroups"
    />{{ i18n.t('bookmarks.matchAll') }}</Label
  >
  <div
    v-for="group in groups"
    :key="group.id"
    class="flex items-center justify-between gap-2"
  >
    <Label class="flex min-w-0 items-center gap-2 wrap-anywhere"
      ><Checkbox
        @update:model-value="emit('toggle', 'groups', group.id)"
        :model-value="filters.groups.includes(group.id)"
      />{{ group.name }}</Label
    >
    <Button
      @click="emit('edit', group)"
      variant="ghost"
      size="sm"
      >{{ i18n.t('bookmarks.rename') }}</Button
    >
  </div>
  <Button
    @click="emit('edit')"
    variant="outline"
    >{{ i18n.t('bookmarks.create') }}</Button
  >
  <div class="flex flex-wrap justify-end gap-2">
    <Button
      @click="emit('reset')"
      variant="outline"
      >{{ i18n.t('archive.clear') }}</Button
    ><Button @click="emit('close')"
      >{{ i18n.t('bookmarks.filtered') }} · {{ count }}</Button
    >
  </div>
</template>
