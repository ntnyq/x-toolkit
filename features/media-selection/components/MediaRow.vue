<script lang="ts" setup>
import {
  convertFromMilliseconds,
  formatDurationClock,
  isUndefined,
  joinNonEmptyValues,
} from '@ntnyq/utils'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import IconButton from '~/components/shared/IconButton.vue'
import { Checkbox } from '~/components/ui/checkbox'
import { Spinner } from '~/components/ui/spinner'
import { MEDIA_KINDS } from '~/constants/media'
import MediaActions from './MediaActions.vue'
import QualityOptions from './QualityOptions.vue'
import type { VNode } from 'vue'
import type { GifDownloadFormat } from '~/features/preferences'
import type { MediaSelectionRow, MediaSelectionScope } from '../types'

/**
 * Resolved media choice and controls for one position in a post.
 */
interface Props {
  /**
   * Media, availability and selection state for this post position.
   */
  row: MediaSelectionRow
  /**
   * Output format used to label animation downloads and size estimates.
   */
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
  /**
   * Verified completion associated with this history entry.
   */
  downloaded?: boolean
}

/**
 * Selection and output preferences supplied by the post list.
 */
const props = defineProps<Props>()

/**
 * Reports rendition, batch membership and scoped download requests.
 */
const emit = defineEmits<{
  select: [url: string]
  check: [checked: boolean]
  download: [event: MouseEvent, scope: MediaSelectionScope]
}>()

defineSlots<{
  default?: () => VNode[]
}>()

/**
 * Distinguishes original photos from playable media and their posters.
 */
const isPhoto = computed(() => props.row.media.kind === MEDIA_KINDS.photo)
/**
 * Suppresses the preview when capture reported an availability issue.
 */
const isUnavailable = computed(
  () => !isUndefined(props.row.media.unavailableReason),
)
/**
 * Small preview URL derived without changing the download source.
 */
const thumbnailUrl = computed(() =>
  isUnavailable.value
    ? undefined
    : props.row.media.imageUrl?.replace('&name=orig', '&name=small'),
)
/**
 * Playback time rounded to seconds with total minutes, or no label.
 */
const durationLabel = computed(() => {
  if (!props.row.media.durationMs) {
    return ''
  }

  const seconds = convertFromMilliseconds(props.row.media.durationMs)

  return formatDurationClock(Math.round(seconds), { mode: 'totalMinutes' })
})
/**
 * Identifies X animations even when saved as MP4.
 */
const isGif = computed(() => props.row.media.kind === MEDIA_KINDS.animatedGif)
/**
 * Localized media kind and one-based position within the post.
 */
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
/**
 * Offers a cover image only for playable media with a preview.
 */
const hasPoster = computed(() => Boolean(thumbnailUrl.value && !isPhoto.value))
/**
 * Shows the menu when a source credit or cover action is available.
 */
const hasActions = computed(() =>
  Boolean(
    props.row.media.sourcePostId
    || props.row.media.sourceAuthor
    || hasPoster.value,
  ),
)
/**
 * Output label for the selected animation preference.
 */
const gifFormat = computed(() =>
  props.gifDownloadFormat === 'gif' ? 'GIF' : 'MP4',
)
/**
 * Availability message, original photo dimensions or playback format.
 */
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
/**
 * Accessible download action for the chosen output.
 */
const downloadLabel = computed(() =>
  isPhoto.value
    ? i18n.t('image.download')
    : isGif.value
      ? i18n.t(
          gifFormat.value === 'GIF' ? 'gif.downloadGif' : 'gif.downloadMp4',
        )
      : i18n.t('download.saveVideo', [props.row.mediaIndex]),
)

/**
 * Identifies the quality selector by its position in the post.
 */
const qualityLabel = computed(() =>
  i18n.t('quality.video', [props.row.mediaIndex]),
)
/**
 * Source duration in milliseconds, omitted for re-encoded GIFs.
 */
const sizeEstimateDurationMs = computed(() =>
  isGif.value && gifFormat.value === 'GIF'
    ? undefined
    : props.row.media.durationMs,
)

/**
 * Fallback glyph for missing previews and unavailable media.
 */
const placeholderIcon = computed(() =>
  isUnavailable.value ? (isPhoto.value ? 'imageOff' : 'videoOff') : 'video',
)

/**
 * Requests this row independently of the batch checkboxes.
 *
 * @param event - Original click forwarded to the submission handler.
 * @param posterOnly - Targets the cover image instead of the playable media.
 */
function handleDownload(event: MouseEvent, posterOnly = false) {
  const { post, mediaIndex } = props.row

  emit('download', event, { postId: post.id, mediaIndex, posterOnly })
}

/**
 * Includes the row in the batch only for an explicit check.
 *
 * @param value - Selection state emitted by the row checkbox.
 */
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
        <HintTooltip
          v-if="thumbnailUrl"
          :text="row.media.altText"
          ><img
            :src="thumbnailUrl"
            :alt="row.media.altText ?? ''"
            referrerpolicy="no-referrer"
            loading="lazy"
            class="size-9.5 shrink-0 rounded-md bg-secondary object-cover"
        /></HintTooltip>
        <div
          v-else
          class="flex size-9.5 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
        >
          <UiIcon
            :name="placeholderIcon"
            class="size-4"
          />
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-[12.5px]/4.75 font-medium">
            {{ mediaLabel }}
            <span
              v-if="downloaded"
              class="inline-flex items-center gap-1 text-[11px] text-emerald-600"
              ><UiIcon
                name="check"
                class="size-3"
              />{{ i18n.t('browsingHistory.downloaded') }}</span
            >
          </p>
          <p
            class="text-[11.5px]/4.75 text-muted-foreground wrap-anywhere tabular-nums"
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
        ><Spinner class="inline mr-1" />{{ i18n.t('common.loading') }}</span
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
        <HintTooltip
          v-if="!row.canDownload && !isUnavailable"
          :text="i18n.t('video.sourceUnavailable')"
          ><span
            tabindex="0"
            class="px-2 text-muted-foreground"
          >
            <UiIcon
              name="help"
              class="size-4"
            />
            <span class="sr-only">{{ i18n.t('video.sourceUnavailable') }}</span>
          </span></HintTooltip
        >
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
