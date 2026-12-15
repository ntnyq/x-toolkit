<script lang="ts" setup>
import { i18n } from '#i18n'
import { Checkbox } from '~/components/ui/checkbox'
import { Label } from '~/components/ui/label'
import { MAX_DOWNLOAD_BATCH_SIZE } from '~/features/downloads/constants'
import DownloadProgress from '~/features/downloads/DownloadProgress.vue'
import DuplicateDownloadNotice from '~/features/downloads/DuplicateDownloadNotice.vue'
import { useDownloadQueue } from '~/features/downloads/useDownloadQueue'
import { useDownloadSubmission } from '~/features/downloads/useDownloadSubmission'
import { useDownloadPreferences } from '~/features/preferences/useDownloadPreferences'
import BatchDownloadBar from './BatchDownloadBar.vue'
import { useHlsChoices } from './hlsChoices'
import MediaPostCard from './MediaPostCard.vue'
import MediaRow from './MediaRow.vue'
import { matchRowDownloads } from './selection'
import { usePageMediaSelection } from './usePageMediaSelection'
import type { VNode } from 'vue'
import type { DownloadAction } from '~/features/downloads/types'
import type { MediaPost } from '~/types/video'
import type { MediaSelectionScope } from './selection'

const props = defineProps<{
  /**
   * Currently visible posts whose media may be selected for a shared batch.
   */
  posts: MediaPost[]
}>()

defineSlots<{
  tools?: () => VNode[]
}>()

const choices = useHlsChoices(() => props.posts)
const { preferences, isReady, preferenceError } = useDownloadPreferences()
const {
  groups,
  rows,
  isSingleItem,
  onlySelectedRow,
  selectedCount,
  downloadableCount,
  checked,
  isOverLimit,
  setVariantUrl,
  setRowChecked,
  setAllChecked,
  createRequests,
} = usePageMediaSelection({
  posts: () => props.posts,
  quality: () => preferences.value.quality,
  choices,
})
const {
  downloads,
  isActionPending,
  progressError,
  performAction,
  refresh,
  message: actionMessage,
  requestError: actionError,
} = useDownloadQueue(() => props.posts.map(post => post.id))
const {
  isPending,
  message,
  requestError,
  duplicateRequests,
  confirmDuplicates,
  dismissDuplicates,
  submit,
} = useDownloadSubmission({
  getPosts: () => props.posts,
  onSubmitted: refresh,
})

const selectionLabel = computed(() => {
  const row = onlySelectedRow.value

  if (row?.media.kind === 'photo') {
    return i18n.t('image.download')
  }

  if (row?.media.kind === 'animated_gif') {
    return i18n.t(
      preferences.value.gifDownloadFormat === 'gif'
        ? 'gif.downloadGif'
        : 'gif.downloadMp4',
    )
  }

  return i18n.t(isSingleItem.value ? 'download.video' : 'download.selection')
})
const isDisabled = computed(() => !isReady.value || isPending.value)
const isBatchDisabled = computed(
  () =>
    isDisabled.value
    || !selectedCount.value
    || isOverLimit.value
    || rows.value.some(row => row.checked && row.loadingChoices),
)
const rowDownloads = computed(() =>
  matchRowDownloads(rows.value, downloads.value),
)

function handleDownload(event: MouseEvent, scope?: MediaSelectionScope) {
  if (!event.isTrusted || isDisabled.value) {
    return
  }

  const selectedRequests = createRequests(scope)

  if (selectedRequests.length > MAX_DOWNLOAD_BATCH_SIZE) {
    return
  }

  submit(selectedRequests)
}

function handleAction(id: number, action: DownloadAction, event: MouseEvent) {
  if (event.isTrusted) {
    performAction(id, action)
  }
}

function handleSelectAll(value: boolean | 'indeterminate') {
  setAllChecked(value === true)
}

function handleConfirmDuplicates(event: MouseEvent) {
  if (event.isTrusted) {
    confirmDuplicates()
  }
}
</script>

<template>
  <div class="min-h-0 flex flex-auto flex-col">
    <div
      v-if="groups.length > 1"
      class="mx-3.5 flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-border"
    >
      <Label
        v-if="downloadableCount"
        class="flex items-center gap-2 text-xs"
      >
        <Checkbox
          @update:model-value="handleSelectAll"
          :model-value="checked"
          :disabled="isDisabled"
        />
        {{ i18n.t('selection.page') }}
      </Label>
      <div
        class="ml-auto flex items-center gap-1 text-xs text-muted-foreground"
      >
        <span v-if="downloadableCount">{{
          i18n.t('selection.available', [downloadableCount])
        }}</span
        ><slot name="tools" />
      </div>
    </div>
    <div
      class="min-h-0 flex-auto overflow-y-auto overscroll-contain px-3.5 wrap-anywhere"
    >
      <DuplicateDownloadNotice
        @confirm="handleConfirmDuplicates"
        @dismiss="dismissDuplicates"
        :count="duplicateRequests.length"
        :disabled="isPending"
      />
      <p
        v-if="message"
        role="status"
        class="py-2 text-xs text-muted-foreground"
      >
        {{ message }}
      </p>
      <p
        v-if="requestError || preferenceError"
        role="alert"
        class="py-2 text-xs text-destructive"
      >
        {{ requestError || preferenceError }}
      </p>
      <p
        v-if="actionMessage"
        role="status"
        class="py-2 text-xs text-muted-foreground"
      >
        {{ actionMessage }}
      </p>
      <p
        v-if="actionError"
        role="alert"
        class="py-2 text-xs text-destructive"
      >
        {{ actionError }}
      </p>
      <p
        v-if="progressError"
        role="status"
        class="py-2 text-xs text-muted-foreground"
      >
        {{ progressError }}
      </p>
      <MediaPostCard
        @select-all="setAllChecked($event, group.post.id)"
        v-for="group in groups"
        :key="group.post.id"
        :post="group.post"
        :checked="group.checked"
        :show-checkbox="group.rows.length > 1 && !!group.downloadableCount"
        :disabled="isDisabled"
      >
        <MediaRow
          @select="setVariantUrl(row.key, $event)"
          @check="setRowChecked(row.key, $event)"
          @download="handleDownload"
          v-for="row in group.rows"
          :key="row.key"
          :row
          :gif-download-format="preferences.gifDownloadFormat"
          :disabled="isDisabled || row.loadingChoices"
          :single="isSingleItem && !!downloadableCount"
        >
          <DownloadProgress
            @action="handleAction"
            :downloads="rowDownloads.get(row.key) ?? []"
            :disabled="isActionPending"
          />
        </MediaRow>
        <template
          v-if="groups.length === 1"
          #tools
        >
          <span v-if="downloadableCount && group.rows.length > 1">{{
            i18n.t('selection.available', [downloadableCount])
          }}</span>
          <slot name="tools" />
        </template>
      </MediaPostCard>
    </div>
    <BatchDownloadBar
      @download="handleDownload"
      v-if="downloadableCount"
      :count="selectedCount"
      :single="isSingleItem"
      :label="selectionLabel"
      :disabled="isBatchDisabled"
      :pending="isPending"
      :save-as="preferences.saveAs"
      :over-limit="isOverLimit"
    />
  </div>
</template>
