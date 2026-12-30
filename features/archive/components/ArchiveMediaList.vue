<script lang="ts" setup>
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  ExternalLink,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Images,
  LayoutGrid,
  List,
  RotateCcw,
} from '@lucide/vue'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Empty } from '~/components/ui/empty'
import { Label } from '~/components/ui/label'
import {
  Pagination,
  PaginationNext,
  PaginationPrevious,
} from '~/components/ui/pagination'
import { Spinner } from '~/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '~/components/ui/tooltip'
import { ARCHIVE_MEDIA_ACTIONS } from '~/schemas/archive/mediaActions'
import {
  ARCHIVE_MEDIA_FORMATS,
  ARCHIVE_MEDIA_STATES,
} from '~/schemas/archive/model'
import { formatBytes } from '~/utils/formatBytes'
import { useArchivePage } from '../composables/useArchivePage'
import { getArchiveChoices, getMediaCount } from '../utils/presentation'
import ArchiveIcon from './ArchiveIcon.vue'
import ArchiveSelect from './ArchiveSelect.vue'
import ArchiveThumbnail from './ArchiveThumbnail.vue'
import type { ArchiveMediaAction } from '~/schemas/archive/mediaActions'
import type {
  ArchiveMediaRecord,
  ArchiveTask,
  StoredArchivePost,
} from '~/schemas/archive/model'
import type { ArchiveManifest, LocalArchiveData } from '../types'

/**
 * Archive data and operation state for browsing posts and media.
 */
interface Props {
  /**
   * Current task for editable views.
   */
  task?: ArchiveTask
  /**
   * Imported read-only data.
   */
  manifest?: ArchiveManifest
  /**
   * Local package matching this task.
   */
  local?: LocalArchiveData
  /**
   * Pending task operation.
   */
  busy: boolean
}

/**
 * Live task or imported manifest used to populate this list.
 */
const props = defineProps<Props>()

/**
 * Requests item or page changes and forwards page loading errors.
 */
const emit = defineEmits<{
  select: [item: ArchiveMediaRecord, action: ArchiveMediaAction]
  selectPage: [sorts: string[], selected: boolean]
  error: [cause: unknown]
}>()

/**
 * Pagination, filters and layout shared by the post and media views.
 */
const {
  status,
  format,
  tab,
  view,
  offset,
  total,
  rows,
  isLoading,
  pageSize,
  resetMediaFilters,
  showFailed,
} = useArchivePage({
  get task() {
    return props.task
  },
  get manifest() {
    return props.manifest
  },
  onError: error => emit('error', error),
})

/**
 * Zero-based row in the preview dialog, or -1 when closed.
 */
const preview = shallowRef(-1)
/**
 * Item awaiting confirmation before another copy is downloaded.
 */
const force = shallowRef<ArchiveMediaRecord>()

/**
 * Previewed row, undefined when the preview is closed.
 */
const current = computed(() => rows.value[preview.value])
/**
 * Enables the tile layout only on the media tab.
 */
const isTileView = computed(
  () => view.value === 'grid' && tab.value === 'media',
)
/**
 * Unfiltered media count from the task or imported manifest.
 */
const mediaTotal = computed(() =>
  props.task ? getMediaCount(props.task) : props.manifest?.media.length,
)
/**
 * Allows selection once collection has ended and downloads are neither active nor paused.
 */
const isEditable = computed(
  () =>
    props.task?.scan === 'completed'
    && !['downloading', 'paused'].includes(props.task.download),
)
/**
 * Shows selection controls for editable tasks with waiting or excluded items.
 */
const shouldShowSelection = computed(
  () =>
    isEditable.value
    && (props.task?.counts.waiting || props.task?.counts.excluded),
)
/**
 * Editable media on the current page, independent of other pages.
 */
const selectable = computed(() =>
  rows.value.flatMap(({ item }) => (item && canSelect(item) ? [item] : [])),
)
/**
 * Page checkbox state computed only from editable rows.
 */
const checked = computed(() => {
  const n = selectable.value.filter(item => item.status === 'waiting').length

  return n === 0
    ? false
    : n === selectable.value.length
      ? true
      : 'indeterminate'
})

/**
 * Layout choices with matching localized tooltips.
 */
const VIEWS = { grid: LayoutGrid, list: List }
/**
 * Both tabs reuse the same page renderer with different data sources.
 */
const PANELS = ['media', 'posts']
/**
 * Localized media status filters including the unfiltered option.
 */
const statuses = getArchiveChoices([
  'allStates',
  ...ARCHIVE_MEDIA_STATES,
] as const)
/**
 * Localized output format filters including the unfiltered option.
 */
const types = getArchiveChoices([
  'allFormats',
  ...ARCHIVE_MEDIA_FORMATS,
] as const)

/**
 * Checks whether a row can switch between waiting and excluded.
 *
 * @param item - Media record associated with the row, if any.
 */
function canSelect(item?: ArchiveMediaRecord) {
  return (
    isEditable.value
    && (item?.status === 'waiting' || item?.status === 'excluded')
  )
}

/**
 * Moves initial dialog focus to the title for keyboard navigation.
 *
 * @param event - Dialog autofocus event whose default target is overridden.
 */
function focusPreview(event: Event) {
  event.preventDefault()
  document.querySelector<HTMLElement>('[data-slot="dialog-title"]')?.focus()
}

/**
 * Uses post text with a summary marker, falling back to media details or post ID.
 *
 * @param post - Stored post supplying the text and completeness marker.
 * @param item - Media record used to label a row without post text.
 */
function caption(post: StoredArchivePost, item?: ArchiveMediaRecord) {
  const text = post.text?.trim()

  return text
    ? text + (post.completeness === 'summary' ? '…' : '')
    : item && tab.value === 'media'
      ? `${i18n.t(`archive.${item.format}`)} ${item.index} · ${post.id}`
      : post.id
}

/**
 * Limits the list caption to the first 120 UTF-16 code units.
 *
 * @param post - Stored post to summarize in the list.
 * @param item - Fallback media details for a post without text.
 */
function shortCaption(post: StoredArchivePost, item?: ArchiveMediaRecord) {
  return caption(post, item).slice(0, 120)
}

/**
 * Determines whether an item can be retried directly or needs confirmation.
 *
 * @param item - Media record whose status determines the available action.
 * @returns The action to offer, or undefined when neither action applies.
 */
function getMediaAction(item: ArchiveMediaRecord) {
  if (['failed', 'unavailable'].includes(item.status)) {
    return ARCHIVE_MEDIA_ACTIONS.retry
  }

  if (['duplicate', 'skipped', 'review'].includes(item.status)) {
    return ARCHIVE_MEDIA_ACTIONS.force
  }
}

/**
 * Retries failed sources immediately and asks before repeating a possible save.
 *
 * @param item - Media record selected for another download attempt.
 */
function retry(item: ArchiveMediaRecord) {
  if (getMediaAction(item) === ARCHIVE_MEDIA_ACTIONS.retry) {
    emit('select', item, ARCHIVE_MEDIA_ACTIONS.retry)
  } else {
    force.value = item
  }
}

/**
 * Requests a forced download for the confirmed item and clears the prompt.
 */
function confirmForce() {
  if (force.value) {
    emit('select', force.value, ARCHIVE_MEDIA_ACTIONS.force)
  }

  force.value = undefined
}

/**
 * Selects all editable rows on this page or clears a fully selected page.
 */
function selectPage() {
  emit(
    'selectPage',
    selectable.value.map(item => item.sort),
    checked.value !== true,
  )
}

watch([tab, offset, format, status, () => props.manifest], () => {
  preview.value = -1
})

defineExpose({
  showFailed,
})
</script>

<template>
  <Tabs
    v-model="tab"
    class="min-w-0"
  >
    <div class="tabsline">
      <TabsList
        :aria-label="i18n.t('archive.title')"
        class="w-auto"
      >
        <TabsTrigger value="media">
          <Images />{{ i18n.t('archive.media') }}<em>{{ mediaTotal }}</em>
        </TabsTrigger>
        <TabsTrigger value="posts">
          <FileText />{{ i18n.t('archive.posts')
          }}<em>{{ task?.checkpoint.selected ?? manifest?.posts.length }}</em>
        </TabsTrigger>
      </TabsList>
      <ToggleGroup
        v-model="view"
        v-if="tab === 'media'"
        :aria-label="i18n.t('archive.mediaView')"
        class="views"
      >
        <Tooltip
          v-for="(icon, key) in VIEWS"
          :key
        >
          <TooltipTrigger as-child>
            <ToggleGroupItem
              :value="key"
              :aria-label="i18n.t(`archive.${key}`)"
            >
              <component :is="icon" />
            </ToggleGroupItem>
          </TooltipTrigger>
          <TooltipContent :side-offset="7">{{
            i18n.t(`archive.${key}`)
          }}</TooltipContent>
        </Tooltip>
      </ToggleGroup>
    </div>
    <TabsContent
      v-for="panel in PANELS"
      :key="panel"
      :value="panel"
    >
      <div
        v-if="tab === 'media'"
        class="bar"
      >
        <template v-if="task && shouldShowSelection">
          <Label
            ><Checkbox
              @update:model-value="selectPage"
              :model-value="checked"
              :disabled="busy || isLoading || !selectable.length"
            />{{ i18n.t('archive.selectPage') }}</Label
          >
          <span class="counter"
            >{{ i18n.t('selection.selected', [task.counts.waiting]) }} /
            {{ mediaTotal }}</span
          >
        </template>
        <span
          v-else
          class="counter"
          >{{ i18n.t('archive.media') }} {{ total }}</span
        >
        <div class="filters">
          <ArchiveSelect
            v-model="status"
            :label="i18n.t('download.progress')"
            :options="statuses"
          /><ArchiveSelect
            v-model="format"
            :label="i18n.t('archive.formats')"
            :options="types"
          />
        </div>
      </div>
      <div
        v-if="rows.length"
        :class="isTileView ? 'tiles' : 'rows'"
        :aria-busy="isLoading"
      >
        <section
          v-for="({ post, item, url }, index) in rows"
          :key="item?.sort ?? post.id"
          :class="[
            isTileView ? 'tile' : 'item',
            { off: item?.status === 'excluded' },
          ]"
        >
          <div :class="isTileView ? 'photo' : 'contents'">
            <Checkbox
              @update:model-value="
                emit('select', item, ARCHIVE_MEDIA_ACTIONS.toggle)
              "
              v-if="tab === 'media' && item && canSelect(item)"
              :class="isTileView ? 'tick' : ''"
              :aria-label="`${i18n.t('archive.select')} ${shortCaption(post, item)}`"
              :model-value="item.status === 'waiting'"
              :disabled="busy || isLoading"
            />
            <Button
              @click="preview = index"
              :class="isTileView ? 'picture' : 'little'"
              :aria-label="`${i18n.t('archive.preview')} ${shortCaption(post, item)}`"
              variant="ghost"
              class="h-auto p-0 has-[>svg]:px-0"
            >
              <ArchiveThumbnail
                :item
                :url
                :local
              />
            </Button>
            <Badge
              v-if="isTileView && item && !canSelect(item)"
              class="stamp"
              >{{ i18n.t(`archive.${item.status}`) }}</Badge
            >
            <ArchiveIcon
              @click="preview = index"
              v-if="isTileView"
              :label="i18n.t('archive.preview')"
              :icon="Expand"
              size="icon-sm"
              class="zoom"
            />
          </div>
          <div :class="isTileView ? 'tilefoot' : 'contents'">
            <div :class="isTileView ? '' : 'text'">
              <b class="line-clamp-2">{{ shortCaption(post, item) }}</b>
              <p>
                <ImageIcon v-if="isTileView" />{{
                  i18n.t(
                    `archive.${tab === 'media' && item ? item.format : post.kind}`,
                  )
                }}
                ·
                {{ post.createdAt?.slice(0, 10) ?? i18n.t('archive.undated') }}
                <template v-if="tab === 'media' && !isTileView && item">
                  <span v-if="item.file">
                    · {{ formatBytes(item.file.bytes) }}</span
                  >
                  <span
                    v-if="item.error"
                    class="danger"
                  >
                    · {{ item.error }}</span
                  >
                </template>
              </p>
            </div>
            <template v-if="tab === 'media' && item">
              <Badge
                v-if="!isTileView"
                :class="[item.status]"
                variant="secondary"
                class="status"
                ><i
                  :class="[item.status]"
                  class="dot"
                />{{ i18n.t(`archive.${item.status}`) }}</Badge
              >
              <ArchiveIcon
                @click="retry(item)"
                v-if="isEditable && getMediaAction(item)"
                :label="
                  i18n.t(
                    getMediaAction(item) === ARCHIVE_MEDIA_ACTIONS.retry
                      ? 'common.retry'
                      : 'download.again',
                  )
                "
                :icon="
                  getMediaAction(item) === ARCHIVE_MEDIA_ACTIONS.retry
                    ? RotateCcw
                    : Download
                "
                :disabled="busy || isLoading"
                size="icon-sm"
              />
              <ArchiveIcon
                @click="preview = index"
                v-if="item.file && !isTileView"
                :label="i18n.t('archive.path')"
                :icon="FolderOpen"
                size="icon-sm"
              />
            </template>
            <ArchiveIcon
              :label="i18n.t('archive.openPost')"
              :icon="ExternalLink"
              :href="`https://x.com/i/status/${post.originalId ?? post.id}`"
              size="icon-sm"
              as="a"
              target="_blank"
              rel="noopener noreferrer"
            />
          </div>
        </section>
      </div>
      <Empty
        v-else
        class="empty"
      >
        <Spinner v-if="isLoading" /><Images v-else />{{
          i18n.t(isLoading ? 'common.loading' : 'archive.empty')
        }}
        <Button
          @click="resetMediaFilters"
          v-if="
            tab === 'media'
            && (status !== 'allStates' || format !== 'allFormats')
          "
          variant="outline"
          >{{ i18n.t('archive.clear') }}</Button
        >
      </Empty>
      <Pagination
        @update:page="offset = ($event - 1) * pageSize"
        :page="Math.floor(offset / pageSize) + 1"
        :items-per-page="pageSize"
        :total
        :aria-label="i18n.t('archive.media')"
        class="pager justify-start"
      >
        <span v-if="task"
          >{{ i18n.t(`archive.${task.reason}`) }} ·
          {{
            i18n.t('archive.matched', [
              task.checkpoint.selected,
              task.checkpoint.position,
            ])
          }}</span
        >
        <span v-else>{{ i18n.t('archive.readOnly') }}</span>
        <span
          >{{ total ? offset + 1 : 0 }}–{{ Math.min(offset + pageSize, total) }}
          / {{ total }}</span
        >
        <HintTooltip :text="i18n.t('archive.prevPage')"
          ><PaginationPrevious
            :disabled="!offset || isLoading"
            :aria-label="i18n.t('archive.prevPage')"
            size="icon-sm"
            class="px-0 sm:pr-0"
            ><ChevronLeft /></PaginationPrevious
        ></HintTooltip>
        <HintTooltip :text="i18n.t('archive.nextPage')"
          ><PaginationNext
            :disabled="offset + pageSize >= total || isLoading"
            :aria-label="i18n.t('archive.nextPage')"
            size="icon-sm"
            class="px-0 sm:pr-0"
            ><ChevronRight /></PaginationNext></HintTooltip
      ></Pagination>
    </TabsContent>
  </Tabs>
  <Dialog
    @update:open="preview = -1"
    :open="!!current"
  >
    <DialogContent
      @open-auto-focus="focusPreview"
      v-if="current"
      class="sm:max-w-3xl"
    >
      <DialogTitle tabindex="-1"
        >{{ i18n.t('archive.preview') }} {{ offset + preview + 1 }} /
        {{ total }}</DialogTitle
      >
      <ArchiveThumbnail
        :key="current.item?.sort ?? current.post.id"
        :item="current.item"
        :url="current.url"
        :local
        large
      />
      <DialogDescription
        >@{{ current.post.author }} ·
        {{ current.post.createdAt?.slice(0, 10) ?? i18n.t('archive.undated') }}
        <template v-if="current.item">
          · {{ i18n.t(`archive.${current.item.status}`) }}</template
        ></DialogDescription
      >
      <p class="max-h-44 overflow-auto whitespace-pre-wrap">
        {{ caption(current.post, current.item) }}
      </p>
      <code v-if="current.item?.file">{{ current.item.file.path }}</code>
      <div class="buttons">
        <ArchiveIcon
          @click="preview--"
          :icon="ChevronLeft"
          :label="i18n.t('archive.previous')"
          :disabled="!preview"
        />
        <ArchiveIcon
          @click="preview++"
          :icon="ChevronRight"
          :label="i18n.t('archive.next')"
          :disabled="preview + 1 >= rows.length"
        />
        <Button
          @click="emit('select', current.item, ARCHIVE_MEDIA_ACTIONS.toggle)"
          v-if="tab === 'media' && current.item && canSelect(current.item)"
          :disabled="busy || isLoading"
          >{{
            i18n.t(
              current.item.status === 'waiting'
                ? 'archive.deselect'
                : 'archive.select',
            )
          }}</Button
        >
      </div>
    </DialogContent></Dialog
  >
  <AlertDialog
    @update:open="force = undefined"
    :open="!!force"
    ><AlertDialogContent
      ><AlertDialogTitle>{{ i18n.t('download.again') }}</AlertDialogTitle
      ><AlertDialogDescription>{{
        i18n.t('download.duplicateNotice', [1])
      }}</AlertDialogDescription
      ><AlertDialogFooter
        ><AlertDialogCancel>{{ i18n.t('common.cancel') }}</AlertDialogCancel
        ><AlertDialogAction @click="confirmForce">{{
          i18n.t('download.again')
        }}</AlertDialogAction></AlertDialogFooter
      ></AlertDialogContent
    ></AlertDialog
  >
</template>
