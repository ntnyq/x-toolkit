<script lang="ts" setup>
import { ChevronLeft, ChevronRight, Copy } from '@lucide/vue'
import { useTimeoutFn, useWindowSize } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import {
  Pagination,
  PaginationNext,
  PaginationPrevious,
} from '~/components/ui/pagination'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '~/components/ui/table'
import { activeLocale } from '~/utils/language'
import { filterAdRows, formatFieldPath } from '../utils/rows'
import type { AdRow } from '../types'

/**
 * Rows, search scope and accessible labels for one counter table.
 */
const props = defineProps<{
  /**
   * Unfiltered counters for one tab or API group.
   */
  rows: AdRow[]
  /**
   * Reset search and pagination when the operation or category changes.
   */
  scope?: string
  /**
   * Accessible name of the first table column.
   */
  heading: string
  /**
   * Initial message when no events have been recorded.
   */
  emptyLabel?: string
  /**
   * Explanation of how these counters are collected.
   */
  hint?: string
  /**
   * Additional context for the timeline parameters.
   */
  extraHint?: string
}>()

/**
 * Available viewport dimensions in CSS pixels.
 */
const { height, width } = useWindowSize()

/**
 * Restore the result range two seconds after the last copy attempt.
 */
const { start: resetFeedback } = useTimeoutFn(clearFeedback, 2000, {
  immediate: false,
})

/**
 * Match full field paths even when the displayed label is shortened.
 */
const query = shallowRef('')
/**
 * One-based index shared by the navigation buttons.
 */
const page = shallowRef(1)
/**
 * Announce clipboard results without relying on a toast outside the modal.
 */
const feedback = shallowRef('')

/**
 * Reserve 280px for controls and hints in an 80dvh dialog with 49px rows.
 */
const pageSize = computed(() =>
  Math.max(6, Math.min(10, Math.floor((height.value * 0.8 - 280) / 49))),
)
/**
 * Sort before slicing so each page follows the same ranking.
 */
const matches = computed(() => filterAdRows(props.rows, query.value))
/**
 * Keep a valid first page when storage is cleared in another tab.
 */
const pages = computed(() =>
  Math.max(1, Math.ceil(matches.value.length / pageSize.value)),
)
/**
 * Zero-based offset of the first visible counter.
 */
const start = computed(() => (page.value - 1) * pageSize.value)
/**
 * Limit rendered counters to the current page.
 */
const visibleRows = computed(() =>
  matches.value.slice(start.value, start.value + pageSize.value),
)

/**
 * Show the current range again once the clipboard message expires.
 */
function clearFeedback() {
  feedback.value = ''
}

/**
 * @param path - Full path without its JSON type or display abbreviation.
 */
async function copyPath(path: string) {
  try {
    await navigator.clipboard.writeText(path)
    feedback.value = i18n.t('adStats.copied')
  } catch {
    feedback.value = i18n.t('adStats.copyFailed')
  }

  resetFeedback()
}

watch(
  () => props.scope,
  () => {
    query.value = ''
    page.value = 1
    feedback.value = ''
  },
)
watch([query, pageSize], () => {
  page.value = 1
})
watch(pages, count => {
  page.value = Math.min(page.value, count)
})
watch([page, query], () => {
  feedback.value = ''
})
</script>

<template>
  <div class="flex shrink-0 flex-col gap-2 sm:flex-row">
    <Input
      v-model="query"
      :placeholder="i18n.t('adStats.filter')"
      :aria-label="i18n.t('adStats.filter')"
      type="search"
      class="min-w-0 text-xs sm:flex-1"
    /><slot />
  </div>
  <div
    :key="`${scope}:${query}:${page}`"
    class="mt-2 min-h-16 overflow-y-auto text-xs wrap-anywhere"
  >
    <Table class="text-xs table-fixed text-start tabular-nums">
      <TableHeader class="sticky top-0 z-10 bg-muted text-muted-foreground">
        <TableRow>
          <TableHead
            class="whitespace-normal text-muted-foreground w-[52%] px-1 py-2 text-start"
            >{{ heading }}</TableHead
          >
          <TableHead
            class="whitespace-normal text-muted-foreground px-1 text-end"
            >{{ i18n.t('adStats.session') }}</TableHead
          >
          <TableHead
            aria-sort="descending"
            class="whitespace-normal text-muted-foreground px-1 text-end"
          >
            {{ i18n.t('adStats.lifetime') }} ↓
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow
          v-for="row in visibleRows"
          :key="row.key"
        >
          <TableCell class="whitespace-normal px-1 py-2">
            <HintTooltip
              v-if="row.path"
              :text="row.path"
            >
              <Button
                @click="copyPath(row.path)"
                :aria-label="i18n.t('adStats.copyPath', [row.path])"
                variant="ghost"
                size="xs"
                class="h-auto max-w-full justify-start px-0 text-start font-mono whitespace-normal has-[>svg]:px-0"
                ><span class="min-w-0 wrap-anywhere">{{
                  formatFieldPath(row.path, width)
                }}</span><Copy aria-hidden="true"
              /></Button>
            </HintTooltip>
            <template v-else>{{ row.label }}</template>
            <span
              v-if="row.detail"
              :class="{ 'font-mono text-[11px]': row.path }"
              class="block text-muted-foreground"
              >{{ row.detail }}</span
            >
          </TableCell>
          <TableCell class="whitespace-normal px-1 text-end">
            {{ row.session.toLocaleString(activeLocale) }}
          </TableCell>
          <TableCell class="whitespace-normal px-1 text-end">
            {{ row.total.toLocaleString(activeLocale) }}
          </TableCell>
        </TableRow>
        <TableRow v-if="!matches.length">
          <TableCell
            colspan="3"
            class="whitespace-normal py-5 text-center text-muted-foreground"
          >
            {{ !query && emptyLabel ? emptyLabel : i18n.t('archive.empty') }}
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
    <p
      v-if="hint"
      class="mt-3 text-muted-foreground"
    >
      {{ hint }}
    </p>
    <p
      v-if="extraHint"
      class="mt-2 text-muted-foreground"
    >
      {{ extraHint }}
    </p>
  </div>
  <div
    class="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-1 text-xs tabular-nums"
  >
    <span
      role="status"
      class="text-muted-foreground"
      >{{
        feedback
        || (matches.length
          ? i18n.t('adStats.range', [
              String(start + 1),
              String(start + visibleRows.length),
              String(matches.length),
            ])
          : '')
      }}</span
    >
    <Pagination
      v-model:page="page"
      v-if="pages > 1"
      :items-per-page="pageSize"
      :total="matches.length"
      :aria-label="heading"
      class="mx-0 w-auto items-center gap-2"
    >
      <PaginationPrevious
        :aria-label="i18n.t('archive.prevPage')"
        size="icon-sm"
        class="px-0 sm:pr-0 border border-input"
        ><ChevronLeft
      /></PaginationPrevious>
      {{ page }} / {{ pages }}
      <PaginationNext
        :aria-label="i18n.t('archive.nextPage')"
        size="icon-sm"
        class="px-0 sm:pl-0 border border-input"
        ><ChevronRight
      /></PaginationNext>
    </Pagination>
  </div>
</template>
