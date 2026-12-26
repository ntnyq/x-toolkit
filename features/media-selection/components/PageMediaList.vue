<script lang="ts" setup>
import { i18n } from '#i18n'
import { Alert } from '~/components/ui/alert'
import { Checkbox } from '~/components/ui/checkbox'
import { Label } from '~/components/ui/label'
import { ScrollArea } from '~/components/ui/scroll-area'
import {
  DownloadProgress,
  DuplicateDownloadNotice,
} from '~/features/downloads/components'
import {
  useDownloadQueue,
  useDownloadSubmission,
} from '~/features/downloads/composables'
import { MAX_DOWNLOAD_BATCH_SIZE } from '~/features/downloads/constants'
import { useDownloadPreferences } from '~/features/preferences/composables/useDownloadPreferences'
import { useHlsChoices } from '../composables/useHlsChoices'
import { usePageMediaSelection } from '../composables/usePageMediaSelection'
import { matchRowDownloads } from '../utils/selection'
import BatchDownloadBar from './BatchDownloadBar.vue'
import MediaPostCard from './MediaPostCard.vue'
import MediaRow from './MediaRow.vue'
import type { VNode } from 'vue'
import type { DownloadAction } from '~/features/downloads/types'
import type { MediaPost } from '~/types/video'
import type { MediaSelectionScope } from '../types'

/**
 * Posts shared by the selection model and progress display.
 */
const props = defineProps<{
  /**
   * Currently visible posts whose media may be selected for a shared batch.
   */
  posts: MediaPost[]
  /**
   * Completed one-based media positions supplied only for a history handoff.
   */
  completedMedia?: number[]
}>()

defineSlots<{
  tools?: () => VNode[]
}>()

/**
 * HLS renditions resolved for the currently displayed sources.
 */
const choices = useHlsChoices(() => props.posts)
/**
 * Saved quality and output preferences with initial read status.
 */
const { preferences, isReady, preferenceError } = useDownloadPreferences()
/**
 * Shared selection model for row, post and page controls.
 */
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
  completedMedia: props.completedMedia,
})
/**
 * Queue actions and progress restricted to the visible posts.
 */
const {
  downloads,
  isActionPending,
  progressError,
  performAction,
  refresh,
  message: actionMessage,
  requestError: actionError,
} = useDownloadQueue(() => props.posts.map(post => post.id))
/**
 * Submission feedback and duplicate prompts for the current selection.
 */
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

/**
 * Footer action tailored to the only selected item when possible.
 */
const selectionLabel = computed(() => {
  if (selectedCount.value > 1) {
    return i18n.t('download.pageSelected', [selectedCount.value])
  }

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
/**
 * Prevents submission until preferences load and while a request is pending.
 */
const isDisabled = computed(() => !isReady.value || isPending.value)
/**
 * Also blocks empty, oversized and unresolved HLS selections.
 */
const isBatchDisabled = computed(
  () =>
    isDisabled.value
    || !selectedCount.value
    || isOverLimit.value
    || rows.value.some(row => row.checked && row.loadingChoices),
)
/**
 * Queue entries grouped by the media row they describe.
 */
const rowDownloads = computed(() =>
  matchRowDownloads(rows.value, downloads.value),
)

/**
 * Submits a trusted selection without truncating oversized batches.
 *
 * @param event - Click on a row or footer action.
 * @param scope - Optional post, media position or poster target.
 */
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

/**
 * Dispatches a queue action from a trusted progress control.
 *
 * @param id - Queue ID of the selected download.
 * @param action - Operation requested for this download.
 * @param event - Click whose origin is checked before dispatch.
 */
function handleAction(id: number, action: DownloadAction, event: MouseEvent) {
  if (event.isTrusted) {
    performAction(id, action)
  }
}

/**
 * Applies the page checkbox to all downloadable rows.
 *
 * @param value - Checked, unchecked or mixed state of the page checkbox.
 */
function handleSelectAll(value: boolean | 'indeterminate') {
  setAllChecked(value === true)
}

/**
 * Resubmits the remaining duplicates after explicit confirmation.
 *
 * @param event - Click confirming the repeated downloads.
 */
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
        }}</span><slot name="tools" />
      </div>
    </div>
    <ScrollArea class="min-h-0 flex-auto wrap-anywhere">
      <div class="px-3.5">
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
        <Alert
          v-if="requestError || preferenceError"
          variant="destructive"
          role="alert"
          class="my-2 block p-2 text-xs"
        >
          {{ requestError || preferenceError }}
        </Alert>
        <p
          v-if="actionMessage"
          role="status"
          class="py-2 text-xs text-muted-foreground"
        >
          {{ actionMessage }}
        </p>
        <Alert
          v-if="actionError"
          variant="destructive"
          role="alert"
          class="my-2 block p-2 text-xs"
        >
          {{ actionError }}
        </Alert>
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
            :downloaded="completedMedia?.includes(row.mediaIndex)"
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
        <p
          v-if="completedMedia?.length && !isSingleItem"
          class="py-3 text-xs text-muted-foreground"
        >
          {{ i18n.t('browsingHistory.remaining') }}
        </p>
      </div></ScrollArea
    >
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
