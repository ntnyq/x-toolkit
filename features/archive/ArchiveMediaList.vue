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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { formats, states } from '~/schemas/archive/model'
import { formatBytes } from '~/utils/formatBytes'
import ArchiveIcon from './ArchiveIcon.vue'
import ArchiveSelect from './ArchiveSelect.vue'
import ArchiveThumbnail from './ArchiveThumbnail.vue'
import { archiveChoices, mediaCount } from './presentation'
import { useArchivePage } from './useArchivePage'
import type { Media, StoredPost, Task } from '~/schemas/archive/model'
import type { LocalData } from './sources/localArchive'
import type { Manifest } from './useArchivePage'

interface Props {
  /** Current task for editable views. */
  task?: Task
  /** Imported read-only data. */
  manifest?: Manifest
  /** Local package matching this task. */
  local?: LocalData
  /** Pending task operation. */
  busy: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  select: [item: Media, action: 'toggle' | 'retry' | 'force']
  selectPage: [sorts: string[], selected: boolean]
  error: [cause: unknown]
}>()

const {
  status,
  format,
  tab,
  grid,
  offset,
  total,
  rows,
  loading,
  pageSize,
  reset,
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

const preview = shallowRef(-1)
const force = shallowRef<Media>()

const current = computed(() => rows.value[preview.value])
const tiles = computed(() => grid.value && tab.value === 'media')
const mediaTotal = computed(() =>
  props.task ? mediaCount(props.task) : props.manifest?.media.length,
)
const editable = computed(
  () =>
    props.task?.scan === 'completed'
    && !['downloading', 'paused'].includes(props.task.download),
)
const showSelection = computed(
  () =>
    editable.value
    && (props.task?.counts.waiting || props.task?.counts.excluded),
)
const selectable = computed(() =>
  rows.value.flatMap(({ item }) => (item && canSelect(item) ? [item] : [])),
)
const checked = computed(() => {
  const n = selectable.value.filter(item => item.status === 'waiting').length

  return n === 0
    ? false
    : n === selectable.value.length
      ? true
      : 'indeterminate'
})

const statuses = archiveChoices(['allStates', ...states] as const)
const types = archiveChoices(['allFormats', ...formats] as const)

function canSelect(item?: Media) {
  return (
    editable.value
    && (item?.status === 'waiting' || item?.status === 'excluded')
  )
}

function focusPreview(event: Event) {
  event.preventDefault()
  document.querySelector<HTMLElement>('[data-slot="dialog-title"]')?.focus()
}

function caption(post: StoredPost, item?: Media) {
  const text = post.text?.trim()

  return text
    ? text + (post.completeness === 'summary' ? '…' : '')
    : item && tab.value === 'media'
      ? `${i18n.t(`archive.${item.format}`)} ${item.index} · ${post.id}`
      : post.id
}

function shortCaption(post: StoredPost, item?: Media) {
  return caption(post, item).slice(0, 120)
}

function actionFor(item: Media) {
  if (['failed', 'unavailable'].includes(item.status)) {
    return 'retry'
  }

  if (['duplicate', 'skipped', 'review'].includes(item.status)) {
    return 'force'
  }
}

function retry(item: Media) {
  if (actionFor(item) === 'retry') {
    emit('select', item, 'retry')
  } else {
    force.value = item
  }
}

function confirmForce() {
  if (force.value) {
    emit('select', force.value, 'force')
  }

  force.value = undefined
}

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
  <div class="tabsline">
    <Tabs v-model="tab"
      ><TabsList>
        <TabsTrigger value="media"
          ><Images />{{ i18n.t('archive.media')
          }}<em>{{ mediaTotal }}</em></TabsTrigger
        >
        <TabsTrigger value="posts"
          ><FileText />{{ i18n.t('archive.posts')
          }}<em>{{
            task?.checkpoint.selected ?? manifest?.posts.length
          }}</em></TabsTrigger
        >
      </TabsList></Tabs
    >
    <div
      v-if="tab === 'media'"
      class="views"
    >
      <ArchiveIcon
        @click="grid = true"
        :label="i18n.t('archive.grid')"
        :icon="LayoutGrid"
        :aria-pressed="grid"
        size="icon-sm"
      /><ArchiveIcon
        @click="grid = false"
        :label="i18n.t('archive.list')"
        :icon="List"
        :aria-pressed="!grid"
        size="icon-sm"
      />
    </div>
  </div>
  <div
    v-if="tab === 'media'"
    class="bar"
  >
    <template v-if="task && showSelection">
      <label
        ><Checkbox
          @update:model-value="selectPage"
          :model-value="checked"
          :disabled="busy || loading || !selectable.length"
        />{{ i18n.t('archive.selectPage') }}</label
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
    :class="tiles ? 'tiles' : 'rows'"
    :aria-busy="loading"
  >
    <section
      v-for="({ post, item, url }, index) in rows"
      :key="item?.sort ?? post.id"
      :class="[tiles ? 'tile' : 'item', { off: item?.status === 'excluded' }]"
    >
      <div :class="tiles ? 'photo' : 'contents'">
        <Checkbox
          @update:model-value="emit('select', item, 'toggle')"
          v-if="tab === 'media' && item && canSelect(item)"
          :class="tiles ? 'tick' : ''"
          :aria-label="`${i18n.t('archive.select')} ${shortCaption(post, item)}`"
          :model-value="item.status === 'waiting'"
          :disabled="busy || loading"
        />
        <button
          @click="preview = index"
          :class="tiles ? 'picture' : 'little'"
          :aria-label="`${i18n.t('archive.preview')} ${shortCaption(post, item)}`"
          type="button"
        >
          <ArchiveThumbnail
            :item
            :url
            :local
          />
        </button>
        <span
          v-if="tiles && item && !canSelect(item)"
          class="stamp"
          >{{ i18n.t(`archive.${item.status}`) }}</span
        >
        <ArchiveIcon
          @click="preview = index"
          v-if="tiles"
          :label="i18n.t('archive.preview')"
          :icon="Expand"
          size="icon-sm"
          class="zoom"
        />
      </div>
      <div :class="tiles ? 'tilefoot' : 'contents'">
        <div :class="tiles ? '' : 'text'">
          <b class="line-clamp-2">{{ shortCaption(post, item) }}</b>
          <p>
            <ImageIcon v-if="tiles" />{{
              i18n.t(
                `archive.${tab === 'media' && item ? item.format : post.kind}`,
              )
            }}
            · {{ post.createdAt?.slice(0, 10) ?? i18n.t('archive.undated') }}
            <template v-if="tab === 'media' && !tiles && item">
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
          <span
            v-if="!tiles"
            :class="[item.status]"
            class="status"
            ><i
              :class="[item.status]"
              class="dot"
            />{{ i18n.t(`archive.${item.status}`) }}</span
          >
          <ArchiveIcon
            @click="retry(item)"
            v-if="editable && actionFor(item)"
            :label="
              i18n.t(
                actionFor(item) === 'retry' ? 'common.retry' : 'download.again',
              )
            "
            :icon="actionFor(item) === 'retry' ? RotateCcw : Download"
            :disabled="busy || loading"
            size="icon-sm"
          />
          <ArchiveIcon
            @click="preview = index"
            v-if="item.file && !tiles"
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
  <div
    v-else
    class="empty"
  >
    <Images />{{ i18n.t(loading ? 'common.loading' : 'archive.empty') }}
    <Button
      @click="reset"
      v-if="
        tab === 'media' && (status !== 'allStates' || format !== 'allFormats')
      "
      variant="outline"
      >{{ i18n.t('archive.clear') }}</Button
    >
  </div>
  <div class="pager">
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
      >{{ total ? offset + 1 : 0 }}–{{ Math.min(offset + pageSize, total) }} /
      {{ total }}</span
    >
    <ArchiveIcon
      @click="offset -= pageSize"
      :label="i18n.t('archive.prevPage')"
      :icon="ChevronLeft"
      :disabled="!offset || loading"
      size="icon-sm"
    />
    <ArchiveIcon
      @click="offset += pageSize"
      :label="i18n.t('archive.nextPage')"
      :icon="ChevronRight"
      :disabled="offset + pageSize >= total || loading"
      size="icon-sm"
    />
  </div>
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
          @click="emit('select', current.item, 'toggle')"
          v-if="tab === 'media' && current.item && canSelect(current.item)"
          :disabled="busy || loading"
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
