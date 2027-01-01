<script lang="ts" setup>
import { Film, ImageIcon, Radio, Video } from '@lucide/vue'
import { computed } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { activeLocale } from '~/utils/language'
import { buildVisibleBookmarks, format } from '../utils/display'
import type { Group, StoredBookmark } from '~/schemas/bookmarks/model'

const props = defineProps<{
  /**
   * Snapshots on the current page.
   */
  rows: StoredBookmark[]
  /**
   * Groups in account display order.
   */
  groups: Group[]
  /**
   * Checked IDs across all pages.
   */
  selected: Set<string>
}>()

const emit = defineEmits<{
  /**
   * Update only the supplied rows.
   */
  select: [rows: StoredBookmark[], checked: boolean]
  /**
   * Forward the row trigger to restore focus after dismissal.
   */
  open: [event: MouseEvent, row: StoredBookmark]
}>()

/**
 * Keep display calculations independent of checkbox updates.
 */
const visibleBookmarks = computed(() =>
  buildVisibleBookmarks(props.rows, props.groups),
)

/**
 * Icons paired with the localized labels in each bookmark row.
 */
const MEDIA_ICONS = {
  photo: ImageIcon,
  video: Video,
  animated_gif: Film,
  replay: Radio,
}

/**
 * Keep the year for older posts and the full timestamp in the tooltip.
 * @param time - Publication date from the captured post.
 * @returns Localized short date and time or a placeholder for missing metadata.
 */
function formatPublishedTime(time?: string) {
  if (!time) {
    return '—'
  }

  const date = new Date(time)

  return date.toLocaleString(activeLocale.value, {
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
</script>

<template>
  <article
    v-for="{ row, groups: rowGroups, mediaCounts } in visibleBookmarks"
    :key="row.id"
    class="flex gap-3 border-b py-4"
  >
    <Checkbox
      @update:model-value="emit('select', [row], !!$event)"
      :model-value="selected.has(row.id)"
      :aria-label="`${i18n.t('archive.select')} ${row.id}`"
      class="mt-1"
    />
    <Button
      @click="emit('open', $event, row)"
      variant="ghost"
      class="block h-auto min-w-0 flex-1 space-y-2 rounded-lg p-0 text-left font-normal whitespace-normal hover:bg-muted/50 dark:hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span class="flex w-full flex-wrap items-baseline gap-2 wrap-anywhere"
        ><strong>{{ row.name || `@${row.author}` }}</strong
        ><span
          v-if="row.name"
          class="text-muted-foreground"
          >@{{ row.author }}</span
        ><span
          :title="format(row.createdAt)"
          class="ml-auto text-xs text-muted-foreground"
          >{{ formatPublishedTime(row.createdAt) }}</span
        ></span
      >
      <span
        class="line-clamp-3 leading-relaxed whitespace-pre-wrap wrap-anywhere"
        >{{
          row.text || i18n.t(row.empty ? 'bookmarks.noText' : 'bookmarks.none')
        }}</span
      >
      <span
        class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
      >
        <span
          v-for="g in rowGroups"
          :key="g.id"
          class="rounded-md bg-secondary px-2 py-1 text-secondary-foreground"
          >{{ g.name }}</span
        >
        <span v-if="row.unavailable">{{
          i18n.t('bookmarks.unavailable')
        }}</span>
        <span v-if="row.completeness === 'summary' && !row.empty">{{
          i18n.t('bookmarks.summary')
        }}</span>
        <span
          v-for="[kind, count] in mediaCounts"
          :key="kind"
          class="inline-flex items-center gap-1.25"
          ><component
            :is="MEDIA_ICONS[kind]"
            class="size-3.75"
            aria-hidden="true"
          />{{ i18n.t(`archive.${kind}`) }} {{ count }}</span
        >
      </span>
    </Button>
  </article>
</template>
