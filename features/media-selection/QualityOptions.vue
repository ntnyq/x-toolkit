<script lang="ts" setup>
import { onClickOutside } from '@vueuse/core'
import { ListboxContent, ListboxItem, ListboxRoot } from 'reka-ui'
import { i18n } from '#i18n'
import { formatBytes } from '~/utils/formatBytes'
import { estimateVariantBytes, formatVariant } from '~/utils/video/variants'
import { choiceKey } from './selection'
import type { QualityChoice } from './selection'

const props = defineProps<{
  variants: QualityChoice[]
  selected: QualityChoice
  durationMs?: number
  label: string
  disabled: boolean
}>()

const emit = defineEmits<{
  select: [url: string]
}>()

const listboxRef = useTemplateRef('listboxRef')
const panelRef = useTemplateRef('panelRef')

const triggerRef = useTemplateRef('triggerRef')

const isQualityOpen = shallowRef(false)

const resolutionLabel = computed(() => {
  const { width, height } = props.selected

  return width && height
    ? `${Math.min(width, height)}p`
    : 'hls' in props.selected
      ? i18n.t('quality.auto')
      : i18n.t('quality.original')
})
const details = computed(() => {
  const label = formatVariant(
    props.selected,
    'hls' in props.selected ? 'HLS' : i18n.t('quality.originalMp4'),
  )
  const bytes = estimateVariantBytes(props.selected, props.durationMs)

  return bytes ? `${label} · ≈ ${formatBytes(bytes)}` : label
})

const qualityId = useId()

function formatResolution(item: QualityChoice) {
  if (item.width && item.height) {
    return `${item.width} × ${item.height}`
  }

  return i18n.t('hls' in item ? 'quality.auto' : 'quality.original')
}

function formatEstimatedSize(variant: QualityChoice) {
  const bytes = estimateVariantBytes(variant, props.durationMs)

  return bytes ? formatBytes(bytes) : '—'
}

function close() {
  isQualityOpen.value = false
  triggerRef.value?.focus()
}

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
  <button
    @click="isQualityOpen = !isQualityOpen"
    @keydown.down.prevent="isQualityOpen = true"
    v-if="variants.length > 1"
    ref="triggerRef"
    :aria-label="`${label} · ${resolutionLabel}`"
    :aria-expanded="isQualityOpen"
    :aria-controls="isQualityOpen ? qualityId : undefined"
    :title="details"
    :disabled
    type="button"
    class="mr-1 flex h-8 cursor-pointer items-center gap-1 rounded-md border border-border px-1.5 text-xs font-medium tabular-nums hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 aria-expanded:bg-secondary"
  >
    {{ resolutionLabel }}
    <UiIcon
      :class="{ 'rotate-180': isQualityOpen }"
      name="chevronDown"
      class="size-3.5 text-muted-foreground"
    />
  </button>
  <span
    v-else
    :title="details"
    class="px-2 text-xs tabular-nums text-muted-foreground"
    >{{ resolutionLabel }}</span
  >

  <div
    @keydown.esc.stop.prevent="close"
    v-if="isQualityOpen && variants.length > 1"
    ref="panelRef"
    :id="qualityId"
    class="col-span-full row-start-2 mb-[5px] rounded-lg border border-border bg-popover p-1 text-xs text-popover-foreground shadow-sm tabular-nums @container"
  >
    <div class="quality-line h-[26px] text-[11px] text-muted-foreground">
      <span>{{ i18n.t('quality.resolution') }}</span>
      <span>{{ i18n.t('quality.bitrate') }}</span>
      <span>{{ i18n.t('quality.estimatedSize') }}</span>
    </div>
    <ListboxRoot
      ref="listboxRef"
      :model-value="choiceKey(selected)"
      :disabled
      selection-behavior="replace"
    >
      <ListboxContent
        :aria-label="label"
        class="max-h-54 overflow-y-auto overscroll-contain outline-none"
      >
        <ListboxItem
          @select.prevent="select(choiceKey(item))"
          v-for="(item, index) in variants"
          :key="choiceKey(item)"
          :value="choiceKey(item)"
          class="quality-line min-h-11 cursor-pointer rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[state=checked]:bg-secondary"
        >
          <span class="flex flex-col items-start font-medium">
            <span>{{ formatResolution(item) }}</span>
            <span
              class="flex items-center gap-1 text-[10px] text-muted-foreground"
            >
              {{ 'hls' in item ? 'HLS' : 'MP4' }}
              <span
                v-if="!index && (item.width || item.bitrate)"
                class="rounded border border-input px-0.5 text-[10px] leading-3.5 text-muted-foreground"
                >{{ i18n.t('quality.highestSuffix') }}</span
              >
            </span>
          </span>
          <span>{{
            item.bitrate ? `${(item.bitrate / 1_000_000).toFixed(2)} Mbps` : '—'
          }}</span>
          <span>{{ formatEstimatedSize(item) }}</span>
          <UiIcon
            v-if="choiceKey(item) === choiceKey(selected)"
            name="check"
            class="size-4 justify-self-end"
          />
        </ListboxItem>
      </ListboxContent>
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
