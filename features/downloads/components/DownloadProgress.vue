<script lang="ts" setup>
import { isUndefined } from '@ntnyq/utils'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import IconButton from '~/components/shared/IconButton.vue'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'
import { Progress } from '~/components/ui/progress'
import { MEDIA_KINDS } from '~/constants/media'
import { formatBytes } from '~/utils/formatBytes'
import { localizeDownloadError } from '~/utils/i18n'
import {
  DOWNLOAD_ACTIONS,
  DOWNLOAD_PHASES,
  DOWNLOAD_STATE_LABELS,
  DOWNLOAD_STATES,
} from '../constants'
import { isTerminalDownload, splitDownloadFilename } from '../utils/history'
import DownloadMenu from './DownloadMenu.vue'
import type { IconName } from '~/types/icon'
import type { DownloadAction, DownloadState, DownloadStatus } from '../types'

/**
 * Queue entries and controls available in this view.
 */
interface Props {
  /**
   * Owned downloads whose status and available actions are displayed.
   */
  downloads: DownloadStatus[]
  /**
   * Whether download actions are temporarily unavailable.
   */
  disabled: boolean
  /**
   * Displays source post and author for mixed-post lists.
   * @default false
   */
  showPost?: boolean
  /**
   * Offers removal of terminal records from extension history.
   * @default false
   */
  canRemove?: boolean
}

defineProps<Props>()

/**
 * Forwards the original click so the caller can check its origin.
 */
const emit = defineEmits<{
  action: [id: number, action: DownloadAction, event: MouseEvent]
  remove: [id: number, event: MouseEvent]
}>()

/**
 * Task rows expanded by either the filename or its overflow menu.
 */
const detailIds = ref(new Set<number>())

/**
 * Formats history timestamps using the extension language.
 */
const dateFormatter = computed(
  () =>
    new Intl.DateTimeFormat(i18n.t('extension.language'), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }),
)

/**
 * Uses fetching progress when available, then falls back to byte counts.
 *
 * @param item - Transfer with phase progress or received and total byte counts.
 * @returns Whole percent, or undefined for an indeterminate transfer.
 */
function getProgressPercent(item: DownloadStatus) {
  if (
    item.progress?.phase === DOWNLOAD_PHASES.fetching
    && item.progress.total
  ) {
    return Math.floor((100 * item.progress.completed) / item.progress.total)
  }

  if (item.totalBytes <= 0) {
    return undefined
  }

  return Math.min(100, Math.floor((item.bytesReceived / item.totalBytes) * 100))
}

/**
 * Allows queued HLS tasks and queued or active native MP4s to pause.
 *
 * @param item - Download whose format and queue state determine pause support.
 */
function canPause(item: DownloadStatus) {
  if (item.format === 'hls') {
    return item.state === DOWNLOAD_STATES.queued
  }

  return (
    !item.format
    && (item.state === DOWNLOAD_STATES.queued
      || item.state === DOWNLOAD_STATES.inProgress)
  )
}

/**
 * Describes the current processing phase in terms of the output format.
 *
 * @param item - Download with the current file processing phase.
 * @returns An empty string for downloads without file task progress.
 */
function getProgressLabel(item: DownloadStatus) {
  const { format, progress } = item

  if (!progress) {
    return ''
  }

  const { phase } = progress

  if (format === 'image' && phase === DOWNLOAD_PHASES.permission) {
    return i18n.t('image.permissionDenied')
  }

  if (format === 'image' || format === 'gif') {
    if (phase === DOWNLOAD_PHASES.fetching) {
      return i18n.t(
        format === 'gif' && progress.total
          ? 'gif.encoding'
          : `${format}.fetching`,
      )
    }

    if (phase === DOWNLOAD_PHASES.waiting || phase === DOWNLOAD_PHASES.saving) {
      return i18n.t(`${format}.${phase}`)
    }
  }

  if (phase === DOWNLOAD_PHASES.fetching) {
    return i18n.t('replay.fetching', [progress.completed, progress.total])
  }

  return i18n.t(
    phase === DOWNLOAD_PHASES.permission
      ? 'replay.permissionDenied'
      : `replay.${phase}`,
  )
}

/**
 * Labels the one-based post position, distinguishing posters from photos.
 *
 * @param item - Download with the media position and optional poster kind.
 */
function getMediaNumber(item: DownloadStatus) {
  if (item.imageKind === MEDIA_KINDS.poster) {
    return i18n.t('image.posterNumber', [item.mediaIndex])
  }

  const kind =
    item.format === 'image' || item.format === 'gif' ? item.format : 'video'

  return i18n.t(`${kind}.number`, [item.mediaIndex])
}

/**
 * Shows the output format and the actual image size when known.
 *
 * @param item - Download with the output format and resolved image size.
 */
function formatLabel(item: DownloadStatus) {
  if (item.format !== 'image') {
    return item.format?.toUpperCase() ?? 'MP4'
  }

  const label = i18n.t(
    item.imageKind === MEDIA_KINDS.poster ? 'history.poster' : 'history.photo',
  )

  if (!item.imageSize) {
    return label
  }

  return `${label} · ${item.imageSize === 'orig' ? i18n.t('image.original') : item.imageSize}`
}

/**
 * Groups browser failure codes and localizes extension errors.
 *
 * @param error - Failure code, with missing codes treated as network errors.
 */
function getFailureMessage(error?: string) {
  if (!error || error.startsWith('NETWORK_')) {
    return i18n.t('errors.networkError')
  }

  if (error.startsWith('SERVER_')) {
    return i18n.t('errors.serverError')
  }

  if (error.startsWith('FILE_')) {
    return i18n.t('errors.fileError')
  }

  return localizeDownloadError(error)
}

/**
 * Selects a status icon with the download glyph as the fallback.
 *
 * @param state - Queue state to represent in the progress display.
 */
function getStateIcon(state: DownloadState): IconName {
  switch (state) {
    case DOWNLOAD_STATES.complete:
      return 'check'
    case DOWNLOAD_STATES.interrupted:
      return 'alert'
    case DOWNLOAD_STATES.paused:
      return 'pause'
    case DOWNLOAD_STATES.queued:
      return 'clock'
    default:
      return 'download'
  }
}

/**
 * Toggles one task without changing the other expanded rows.
 */
function toggleDetails(id: number) {
  if (detailIds.value.has(id)) {
    detailIds.value.delete(id)
  } else {
    detailIds.value.add(id)
  }
}
</script>

<template>
  <section
    v-if="downloads.length"
    :aria-label="i18n.t('download.progress')"
    class="divide-y divide-border"
  >
    <div
      v-for="item in downloads"
      :key="item.id"
      class="py-3 text-xs wrap-anywhere"
    >
      <div class="flex items-center gap-2">
        <div
          :class="
            item.state === DOWNLOAD_STATES.interrupted
              ? 'bg-destructive/10 text-destructive'
              : 'bg-secondary text-muted-foreground'
          "
          class="flex size-7 shrink-0 items-center justify-center rounded-md"
        >
          <UiIcon
            :name="getStateIcon(item.state)"
            class="size-4"
          />
        </div>
        <div class="min-w-0 flex-1">
          <Collapsible
            @update:open="toggleDetails(item.id)"
            :open="detailIds.has(item.id)"
            class="group"
          >
            <HintTooltip :text="item.filename"
              ><CollapsibleTrigger
                :aria-label="item.filename"
                class="flex w-full min-h-5 cursor-pointer text-left items-center rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span
                  v-for="(part, index) in splitDownloadFilename(item.filename)"
                  :key="index"
                  :class="index ? 'shrink-0' : 'truncate'"
                  >{{ part }}</span
                >
                <UiIcon
                  name="chevronDown"
                  class="ml-1.5 size-3 text-muted-foreground group-data-[state=open]:rotate-180"
                /> </CollapsibleTrigger
            ></HintTooltip>
            <CollapsibleContent
              class="my-1.5 rounded-md bg-secondary p-2 text-muted-foreground leading-relaxed"
            >
              <p class="break-all">{{ item.filename }}</p>
              <p>
                {{ i18n.t('video.post') }} {{ item.postId }} /
                {{ getMediaNumber(item) }}
              </p>
              <p v-if="item.startedAt">
                {{ dateFormatter.format(item.startedAt) }}
              </p>
            </CollapsibleContent>
          </Collapsible>
          <HintTooltip
            v-if="showPost"
            :text="item.author && `@${item.author}`"
            ><a
              :href="`https://x.com/i/status/${item.postId}`"
              target="_blank"
              rel="noreferrer"
              class="mt-0.5 flex w-fit max-w-full items-center gap-1 text-[11.5px] text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
              ><span class="truncate">{{
                item.author ? `@${item.author}` : i18n.t('video.post')
              }}</span
              ><UiIcon
                name="external"
                class="size-3" /></a
          ></HintTooltip>
        </div>
        <div class="-mr-1 flex shrink-0">
          <DownloadMenu
            @details="toggleDetails(item.id)"
            v-if="showPost"
            :item
          />
          <IconButton
            @click="emit('action', item.id, DOWNLOAD_ACTIONS.pause, $event)"
            v-if="canPause(item)"
            :disabled
            :label="i18n.t('download.pauseVideo', [item.mediaIndex])"
            icon="pause"
          />
          <IconButton
            @click="emit('action', item.id, DOWNLOAD_ACTIONS.resume, $event)"
            v-if="item.state === DOWNLOAD_STATES.paused"
            :disabled
            :label="i18n.t('download.resumeVideo', [item.mediaIndex])"
            icon="play"
          />
          <IconButton
            @click="emit('action', item.id, DOWNLOAD_ACTIONS.cancel, $event)"
            v-if="!isTerminalDownload(item)"
            :disabled
            :label="i18n.t('download.cancelMedia', [getMediaNumber(item)])"
            icon="close"
          />
          <IconButton
            @click="emit('action', item.id, DOWNLOAD_ACTIONS.retry, $event)"
            v-else-if="item.state !== DOWNLOAD_STATES.complete"
            :disabled
            :label="i18n.t('download.retryMedia', [getMediaNumber(item)])"
            icon="refresh"
          />
          <IconButton
            @click="emit('remove', item.id, $event)"
            v-if="canRemove && isTerminalDownload(item)"
            :disabled
            :label="
              i18n.t('download.removeMediaRecord', [getMediaNumber(item)])
            "
            icon="trash"
          />
        </div>
      </div>
      <Collapsible
        v-if="item.state === DOWNLOAD_STATES.interrupted"
        class="group mt-2.25"
      >
        <CollapsibleTrigger
          class="flex w-full cursor-pointer text-left items-center justify-between gap-2 rounded-sm text-[11.5px] focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span class="truncate text-destructive"
            >{{ formatLabel(item) }} ·
            {{ i18n.t('download.state.interrupted') }} ·
            {{ getFailureMessage(item.error) }}</span
          >
          <span class="flex shrink-0 items-center gap-1 text-muted-foreground"
            >{{ i18n.t('download.details') }}
            <UiIcon
              name="chevronDown"
              class="size-3 group-data-[state=open]:rotate-180"
            />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent
          class="mt-1.5 rounded-md bg-secondary p-2 leading-relaxed"
        >
          {{
            i18n.t('download.interruptedHelp', [
              item.error || i18n.t('errors.networkError'),
            ])
          }}
        </CollapsibleContent>
      </Collapsible>
      <div
        v-else
        class="mt-2.25 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground tabular-nums"
      >
        <span>{{ formatLabel(item) }}</span>
        <span
          v-if="
            (item.state === DOWNLOAD_STATES.inProgress && item.progress)
            || item.progress?.phase === DOWNLOAD_PHASES.permission
          "
        >
          {{ getProgressLabel(item) }}
        </span>
        <span v-else>{{ i18n.t(DOWNLOAD_STATE_LABELS[item.state]) }}</span>
        <template
          v-if="
            item.state === DOWNLOAD_STATES.inProgress
            || item.state === DOWNLOAD_STATES.paused
          "
        >
          <Progress
            :model-value="getProgressPercent(item)"
            :aria-label="
              i18n.t('download.videoProgress', [getMediaNumber(item)])
            "
            class="h-1 min-w-6 flex-1"
          />
          <span v-if="item.format === 'image' && item.bytesReceived > 0">{{
            formatBytes(item.bytesReceived)
          }}</span>
          <span v-else-if="!item.format">
            {{ formatBytes(item.bytesReceived, i18n.t('common.unknownSize')) }}
            / {{ formatBytes(item.totalBytes, i18n.t('common.unknownSize')) }}
          </span>
          <span
            v-if="!isUndefined(getProgressPercent(item))"
            class="font-medium"
            >{{ getProgressPercent(item) }}%</span
          >
        </template>
        <span
          v-else-if="
            item.state === DOWNLOAD_STATES.complete && item.bytesReceived > 0
          "
          >· {{ formatBytes(item.bytesReceived) }}</span
        >
      </div>
    </div>
  </section>
</template>
