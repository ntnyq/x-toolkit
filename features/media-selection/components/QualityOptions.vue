<script lang="ts" setup>
import { onClickOutside } from '@vueuse/core'
import { ListboxContent, ListboxItem, ListboxRoot } from 'reka-ui'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { ScrollArea } from '~/components/ui/scroll-area'
import { formatBytes } from '~/utils/formatBytes'
import { estimateVariantBytes, formatVariant } from '~/utils/video/variants'
import { getChoiceKey } from '../utils/selection'
import type { QualityChoice } from '../types'

/**
 * Available renditions and metadata for a row's quality selector.
 */
const props = defineProps<{
  /**
   * MP4 and HLS choices in display order.
   */
  variants: QualityChoice[]
  /**
   * Current choice shown on the trigger and highlighted when opened.
   */
  selected: QualityChoice
  /**
   * Playback duration in milliseconds for estimating transfer sizes.
   */
  durationMs?: number
  /**
   * Accessible name identifying the media whose quality is being changed.
   */
  label: string
  /**
   * Prevents choosing a different rendition.
   */
  disabled: boolean
}>()

/**
 * Reports the selected MP4 URL or HLS rendition key.
 */
const emit = defineEmits<{
  select: [url: string]
}>()

/**
 * Listbox instance used to highlight the selection on open.
 */
const listboxRef = useTemplateRef('listboxRef')
/**
 * Mounted panel used for scrolling and outside-click detection.
 */
const panelRef = useTemplateRef('panelRef')

/**
 * Button that regains focus when the selector closes.
 */
const triggerRef = useTemplateRef('triggerRef')

/**
 * Whether the quality list is expanded.
 */
const isQualityOpen = shallowRef(false)

/**
 * Shorter edge in pixels, or the automatic or original quality label.
 */
const resolutionLabel = computed(() => {
  const { width, height } = props.selected

  return width && height
    ? `${Math.min(width, height)}p`
    : 'hls' in props.selected
      ? i18n.t('quality.auto')
      : i18n.t('quality.original')
})
/**
 * Selected rendition description with an estimated size when available.
 */
const details = computed(() => {
  const label = formatVariant(
    props.selected,
    'hls' in props.selected ? 'HLS' : i18n.t('quality.originalMp4'),
  )
  const bytes = estimateVariantBytes(props.selected, props.durationMs)

  return bytes ? `${label} · ≈ ${formatBytes(bytes)}` : label
})

/**
 * Connects the trigger to its own quality panel.
 */
const qualityId = useId()

/**
 * Formats pixel dimensions with a format-specific fallback.
 *
 * @param item - Rendition whose dimensions or format supply the label.
 */
function formatResolution(item: QualityChoice) {
  if (item.width && item.height) {
    return `${item.width} × ${item.height}`
  }

  return i18n.t('hls' in item ? 'quality.auto' : 'quality.original')
}

/**
 * Estimates size from bitrate and duration, showing a dash when unknown.
 *
 * @param variant - Rendition supplying the bitrate for the size estimate.
 */
function formatEstimatedSize(variant: QualityChoice) {
  const bytes = estimateVariantBytes(variant, props.durationMs)

  return bytes ? formatBytes(bytes) : '—'
}

/**
 * Collapses the list and restores keyboard focus to the trigger.
 */
function close() {
  isQualityOpen.value = false
  triggerRef.value?.focus()
}

/**
 * Commits an enabled choice and closes the list.
 *
 * @param url - MP4 URL or synthetic HLS choice key.
 */
function select(url: string) {
  if (!props.disabled) {
    emit('select', url)
    close()
  }
}

watch(
  panelRef,
  (panel, _, onCleanup) => {
    if (!panel) {
      return
    }

    listboxRef.value?.highlightSelected()
    panel.scrollIntoView({ block: 'nearest' })
    onCleanup(
      onClickOutside(
        panel,
        () => {
          isQualityOpen.value = false
        },
        { ignore: [triggerRef] },
      ),
    )
  },
  { flush: 'post' },
)
</script>

<template>
  <HintTooltip
    v-if="variants.length > 1"
    :text="details"
    ><Button
      @click="isQualityOpen = !isQualityOpen"
      @keydown.down.prevent="isQualityOpen = true"
      ref="triggerRef"
      :aria-label="`${label} · ${resolutionLabel}`"
      :aria-expanded="isQualityOpen"
      :aria-controls="isQualityOpen ? qualityId : undefined"
      :disabled
      variant="outline"
      size="sm"
      class="mr-1 cursor-pointer gap-1 border-border px-1.5 text-xs tabular-nums shadow-none has-[>svg]:px-1.5 aria-expanded:bg-secondary"
    >
      {{ resolutionLabel }}
      <UiIcon
        :class="{ 'rotate-180': isQualityOpen }"
        name="chevronDown"
        class="size-3.5 text-muted-foreground"
      /> </Button
  ></HintTooltip>
  <HintTooltip
    v-else
    :text="details"
    ><span class="px-2 text-xs tabular-nums text-muted-foreground">{{
      resolutionLabel
    }}</span></HintTooltip
  >

  <div
    @keydown.esc.stop.prevent="close"
    v-if="isQualityOpen && variants.length > 1"
    ref="panelRef"
    :id="qualityId"
    class="col-span-full row-start-2 mb-1.25 rounded-lg border border-border bg-popover p-1 text-xs text-popover-foreground shadow-sm tabular-nums @container"
  >
    <div class="quality-line h-6.5 text-[11px] text-muted-foreground">
      <span>{{ i18n.t('quality.resolution') }}</span>
      <span>{{ i18n.t('quality.bitrate') }}</span>
      <span>{{ i18n.t('quality.estimatedSize') }}</span>
    </div>
    <ListboxRoot
      ref="listboxRef"
      :model-value="getChoiceKey(selected)"
      :disabled
      selection-behavior="replace"
    >
      <ScrollArea class="max-h-54"
        ><ListboxContent
          :aria-label="label"
          class="outline-none"
        >
          <ListboxItem
            @select.prevent="select(getChoiceKey(item))"
            v-for="(item, index) in variants"
            :key="getChoiceKey(item)"
            :value="getChoiceKey(item)"
            class="quality-line min-h-11 cursor-pointer rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[state=checked]:bg-secondary"
          >
            <span class="flex flex-col items-start font-medium">
              <span>{{ formatResolution(item) }}</span>
              <span
                class="flex items-center gap-1 text-[10px] text-muted-foreground"
              >
                {{ 'hls' in item ? 'HLS' : 'MP4' }}
                <Badge
                  v-if="!index && (item.width || item.bitrate)"
                  variant="outline"
                  class="rounded-sm border border-input px-0.5 text-[10px]/3.5 text-muted-foreground"
                  >{{ i18n.t('quality.highestSuffix') }}</Badge
                >
              </span>
            </span>
            <span>{{
              item.bitrate
                ? `${(item.bitrate / 1_000_000).toFixed(2)} Mbps`
                : '—'
            }}</span>
            <span>{{ formatEstimatedSize(item) }}</span>
            <UiIcon
              v-if="getChoiceKey(item) === getChoiceKey(selected)"
              name="check"
              class="size-4 justify-self-end"
            />
          </ListboxItem> </ListboxContent
      ></ScrollArea>
    </ListboxRoot>
  </div>
</template>

<style scoped>
.quality-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 25% 27% 21px;
  align-items: center;
  padding: 0 8px;
  text-align: right;
  white-space: nowrap;
}

.quality-line > :first-child {
  text-align: left;
}

@container (width < 310px) {
  .quality-line {
    grid-template-columns: minmax(0, 1fr) 26% 27% 18px;
    padding: 0 4px;
    font-size: 11px;
  }
}
</style>
