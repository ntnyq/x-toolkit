<script lang="ts" setup>
import {
  convertFromMilliseconds,
  formatDurationClock,
  isUndefined,
  joinNonEmptyValues,
} from '@ntnyq/utils'
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import { Checkbox } from '~/components/ui/checkbox'
import MediaActions from './MediaActions.vue'
import QualityOptions from './QualityOptions.vue'
import type { VNode } from 'vue'
import type { GifDownloadFormat } from '~/features/preferences/types'
import type { MediaSelectionRow, MediaSelectionScope } from './selection'

interface Props {
  row: MediaSelectionRow
  gifDownloadFormat: GifDownloadFormat
  /**
   * Whether download and selection controls are temporarily unavailable.
   */
  disabled: boolean
  /**
   * Hides the row action when the footer is sufficient.
   * @default false
   */
  single?: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  select: [url: string]
  check: [checked: boolean]
  download: [event: MouseEvent, scope: MediaSelectionScope]
}>()

defineSlots<{
  default?: () => VNode[]
}>()

const isPhoto = computed(() => props.row.media.kind === 'photo')
const isUnavailable = computed(
  () => !isUndefined(props.row.media.unavailableReason),
)
const thumbnailUrl = computed(() =>
  isUnavailable.value
    ? undefined
    : props.row.media.imageUrl?.replace('&name=orig', '&name=small'),
)
const durationLabel = computed(() => {
  if (!props.row.media.durationMs) {
    return ''
  }

  const seconds = convertFromMilliseconds(props.row.media.durationMs)

  return formatDurationClock(Math.round(seconds), { mode: 'totalMinutes' })
})
const isGif = computed(() => props.row.media.kind === 'animated_gif')
const mediaLabel = computed(() =>
  i18n.t(
    isPhoto.value
      ? 'image.number'
      : isGif.value
        ? 'gif.number'
        : 'video.number',
    [props.row.mediaIndex],
  ),
)
const hasPoster = computed(() => Boolean(thumbnailUrl.value && !isPhoto.value))
const hasActions = computed(() =>
  Boolean(
    props.row.media.sourcePostId
    || props.row.media.sourceAuthor
    || hasPoster.value,
  ),
)
const gifFormat = computed(() =>
  props.gifDownloadFormat === 'gif' ? 'GIF' : 'MP4',
)
const mediaDetails = computed(() => {
  if (isUnavailable.value) {
    return props.row.media.unavailableReason || i18n.t('image.unavailable')
  }

  if (isPhoto.value) {
    const size = props.row.media.originalSize

    return joinNonEmptyValues(
      [i18n.t('image.original'), size && `${size.width} × ${size.height}`],
      { separator: ' · ' },
    )
  }

  return props.row.variant
    ? isGif.value
      ? gifFormat.value
      : 'hls' in props.row.variant
        ? 'HLS'
        : 'MP4'
    : i18n.t('video.hlsShort')
})
const downloadLabel = computed(() =>
  isPhoto.value
    ? i18n.t('image.download')
    : isGif.value
      ? i18n.t(
          gifFormat.value === 'GIF' ? 'gif.downloadGif' : 'gif.downloadMp4',
        )
      : i18n.t('download.saveVideo', [props.row.mediaIndex]),
)

const qualityLabel = computed(() =>
  i18n.t('quality.video', [props.row.mediaIndex]),
)
const sizeEstimateDurationMs = computed(() =>
  isGif.value && gifFormat.value === 'GIF'
    ? undefined
    : props.row.media.durationMs,
)

const placeholderIcon = computed(() =>
  isUnavailable.value ? (isPhoto.value ? 'imageOff' : 'videoOff') : 'video',
)

function handleDownload(event: MouseEvent, posterOnly = false) {
  const { post, mediaIndex } = props.row

  emit('download', event, { postId: post.id, mediaIndex, posterOnly })
}

function handleCheck(value: boolean | 'indeterminate') {
  emit('check', value === true)
}
</script>

<template>
  <div>
    <div class="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center">
      <div
        class="flex min-h-14 items-center gap-2 pr-2 max-[330px]:gap-1.5 max-[330px]:pr-1.5"
      >
        <Checkbox
          @update:model-value="handleCheck"
          v-if="!single"
          :model-value="row.checked"
          :disabled="disabled || !row.canDownload"
          :aria-label="i18n.t('selection.video', [row.mediaIndex])"
        />
        <img
          v-if="thumbnailUrl"
          :src="thumbnailUrl"
          :alt="row.media.altText ?? ''"
          :title="row.media.altText"
          referrerpolicy="no-referrer"
          loading="lazy"
          class="size-[38px] shrink-0 rounded-md bg-secondary object-cover"
        />
        <div
          v-else
          class="flex size-[38px] shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
        >
          <UiIcon
            :name="placeholderIcon"
            class="size-4"
          />
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-[12.5px] font-medium leading-[19px]">
            {{ mediaLabel }}
          </p>
          <p
            class="text-[11.5px] leading-[19px] text-muted-foreground wrap-anywhere tabular-nums"
          >
            {{ mediaDetails
            }}<span v-if="durationLabel && !isUnavailable">
              · {{ durationLabel }}</span
            >
          </p>
        </div>
      </div>
      <span
        v-if="row.loadingChoices && row.canDownload"
        role="status"
        class="px-2 text-xs text-muted-foreground"
        >{{ i18n.t('common.loading') }}</span
      >
      <QualityOptions
        @select="emit('select', $event)"
        v-else-if="row.variant && row.canDownload"
        :label="qualityLabel"
        :selected="row.variant"
        :variants="row.variants"
        :duration-ms="sizeEstimateDurationMs"
        :disabled
      />
      <div class="col-start-3 row-start-1 -mr-1 flex shrink-0 items-center">
        <span
          v-if="!row.canDownload && !isUnavailable"
          :title="i18n.t('video.sourceUnavailable')"
          class="px-2 text-muted-foreground"
        >
          <UiIcon
            name="help"
            class="size-4"
          />
          <span class="sr-only">{{ i18n.t('video.sourceUnavailable') }}</span>
        </span>
        <MediaActions
          @poster="handleDownload($event, true)"
          v-if="hasActions"
          :has-poster
          :source-author="row.media.sourceAuthor"
          :source-post-id="row.media.sourcePostId"
          :disabled
        />
        <IconButton
          @click="handleDownload($event)"
          v-if="row.canDownload && !single"
          :disabled
          :label="downloadLabel"
          icon="download"
          class="text-foreground"
        />
      </div>
    </div>
    <slot />
  </div>
</template>
