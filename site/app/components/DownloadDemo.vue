<script lang="ts" setup>
import {
  BadgeCheck,
  Bookmark,
  ChartNoAxesColumn,
  Check,
  Download,
  Ellipsis,
  Heart,
  MessageCircle,
  Play,
  Repeat2,
  RotateCcw,
  Upload,
} from '@lucide/vue'
import { useTimeoutFn } from '@vueuse/core'
import { computed, shallowRef } from 'vue'
import { useI18n } from '#imports'
import toolkitIcon from '../../../assets/images/toolkit.svg'
import { Button } from '../../../components/ui/button'
import { Checkbox, CheckboxGroup } from '../../../components/ui/checkbox'
import { Label } from '../../../components/ui/label'
import { RadioGroup, RadioGroupItem } from '../../../components/ui/radio-group'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../components/ui/tabs'
import { DEMO_MODES, READ_STYLES } from '../previews'

/**
 * Completes the preview locally after the 1.5 second progress animation.
 */
const { start, isPending } = useTimeoutFn(completeDemo, 1500, {
  immediate: false,
})

/**
 * Labels for the post and preview controls follow the selected language.
 */
const { t } = useI18n()

/**
 * Whether the button offers to reset the completed preview.
 */
const isComplete = shallowRef(false)
/**
 * Visibility of the panel anchored to the post download action.
 */
const isOpen = shallowRef(true)
/**
 * Current preview, shared by the panel and sample post.
 */
const mode = shallowRef<(typeof DEMO_MODES)[number]>('quality')
/**
 * Read styles are mutually exclusive in the extension.
 */
const readStyle = shallowRef<'read' | 'dim' | 'collapse'>('read')
/**
 * Whether the sample post hides its view count.
 */
const hideViews = shallowRef(false)
/**
 * Expanding a collapsed sample leaves the selected preference intact.
 */
const isExpanded = shallowRef(false)
/**
 * Resolution shared by the video and batch previews.
 */
const quality = shallowRef('1080p')
/**
 * Sample media IDs included in the batch.
 */
const selection = shallowRef(['video', 'photo'])

/**
 * Keep the original post visible when switching back to downloads.
 */
const collapsed = computed(
  () =>
    mode.value === 'layout'
    && readStyle.value === 'collapse'
    && !isExpanded.value,
)

/**
 * Sample batch items, including the video at the chosen resolution.
 */
const media = computed(() => [
  { id: 'video', image: 'train', label: quality.value, format: 'MP4' },
  { id: 'cover', image: 'train', label: t('demo.cover'), format: 'JPG' },
  { id: 'photo', image: 'meadow', label: t('demo.photo'), format: 'JPG' },
])

/**
 * Sample MP4 resolutions and file sizes, highest resolution first.
 */
const qualities = [
  { label: '1080p', size: '18.6 MB' },
  { label: '720p', size: '9.4 MB' },
  { label: '480p', size: '4.2 MB' },
]

/**
 * Marks the simulated transfer as finished until the next selection.
 */
function completeDemo() {
  isComplete.value = true
}

/**
 * Switches the sample panel while preserving the selected video quality.
 * @param next - Preview to display.
 */
function selectMode(next: string | number) {
  const selected = DEMO_MODES.find(item => item === next)

  if (!selected) {
    return
  }

  mode.value = selected
  isExpanded.value = false
  isComplete.value = false
}

/**
 * Restores the sample layout or simulates a download locally.
 */
function toggleDemo() {
  if (mode.value === 'layout') {
    readStyle.value = 'read'
    hideViews.value = false
    isExpanded.value = false
  } else if (isComplete.value) {
    isComplete.value = false
  } else {
    start()
  }
}
</script>

<template>
  <section
    :aria-label="t('demo.name')"
    class="mx-auto flex max-w-216 flex-col items-center justify-center gap-3 text-left text-[15px] md:relative md:flex-row md:gap-5"
  >
    <div
      :class="{ 'md:mr-85': isOpen }"
      class="demo-card min-w-0 md:min-h-95 pb-1.75 motion-safe:animate-enter md:w-131 md:max-w-[calc(100%-340px)] md:px-5 md:pt-4.5 md:pb-2.5 motion-safe:md:transition-[margin-right,background-color,border-color] motion-safe:md:duration-350"
    >
      <div
        v-if="mode === 'layout'"
        class="mb-3 flex items-center gap-2 text-sm text-accent"
      >
        <Check :size="16" /> {{ t('demo.read') }}
        <Button
          @click="isExpanded = true"
          v-if="collapsed"
          variant="ghost"
          class="ml-auto h-auto rounded-full bg-tint px-4 py-1 font-semibold hover:bg-hover"
        >
          {{ t('demo.expand') }}
        </Button>
      </div>
      <div
        v-show="!collapsed"
        :class="{
          'opacity-60 hover:opacity-100 focus-within:opacity-100':
            mode === 'layout' && readStyle === 'dim',
        }"
      >
        <div class="flex items-center gap-1 text-muted max-[461px]:text-[13px]">
          <img
            src="/landing/meadow.webp"
            width="44"
            height="44"
            class="mr-1.5 size-11 rounded-full object-cover object-bottom max-[461px]:size-9"
            alt=""
          />
          <strong class="text-[16px] text-ink">Haru</strong>
          <BadgeCheck
            :size="19"
            class="fill-brand"
            stroke="white"
          />
          <span>@haru_film · {{ t('demo.time') }}</span>
          <Ellipsis
            :size="20"
            class="ml-auto"
          />
        </div>
        <p class="mt-2.5 mb-3.25 text-[17px] max-[461px]:text-[15px]">
          {{ t('demo.post') }}
        </p>
        <div class="relative">
          <img
            :alt="t('demo.image')"
            src="/landing/train.webp"
            width="1040"
            height="585"
            class="aspect-video w-full rounded-[15px] object-cover"
          />
          <span
            class="absolute bottom-2.5 left-2.5 flex items-center gap-1 rounded-[5px] bg-black/75 px-1.5 py-0.5 text-[12px] font-[550] text-white"
          >
            <Play
              :size="11"
              fill="currentColor"
            />
            0:24</span
          >
        </div>
        <div
          class="mt-2 flex items-center justify-between text-[12px] text-muted md:text-[13px] [&>span]:flex [&>span]:items-center [&>span]:gap-0.75 md:[&>span]:gap-1.5 max-[461px]:[&>svg]:hidden"
        >
          <span
            ><MessageCircle
              :size="18"
              class="max-md:w-4"
            />
            24</span
          >
          <span
            ><Repeat2
              :size="18"
              class="max-md:w-4"
            />
            186</span
          >
          <span
            ><Heart
              :size="18"
              class="max-md:w-4"
            />
            2.4K</span
          >
          <span v-if="mode !== 'layout' || !hideViews"
            ><ChartNoAxesColumn
              :size="18"
              class="max-md:w-4"
            />
            36K</span
          >
          <Bookmark
            :size="18"
            class="max-md:w-4"
          />
          <Upload
            :size="18"
            class="max-md:w-4"
          />
          <Button
            @click="isOpen = !isOpen"
            :aria-label="t('demo.panel')"
            :title="t('demo.panel')"
            :aria-expanded="isOpen"
            variant="ghost"
            aria-controls="preview"
            size="icon"
            class="grid size-9.5 place-items-center rounded-full bg-tint text-brand hover:bg-brand hover:text-white motion-safe:animate-highlight"
          >
            <Download class="size-5.25" />
          </Button>
        </div>
      </div>
    </div>
    <Transition
      enter-active-class="motion-safe:[transition:opacity_0.27s_0.16s,transform_0.42s_cubic-bezier(0.2,0.9,0.25,1.16)_0.16s]"
      leave-active-class="motion-safe:transition-[opacity,transform] motion-safe:duration-160"
      enter-from-class="motion-safe:opacity-0 motion-safe:transform-[translate(-26px,16px)_scale(0.88)]"
      leave-to-class="motion-safe:opacity-0 motion-safe:transform-[translate(-26px,16px)_scale(0.88)]"
      appear
    >
      <div
        v-show="isOpen"
        id="preview"
        class="demo-card flex-none origin-top-right md:absolute md:right-0 md:w-80 md:origin-bottom-left md:p-4.5"
      >
        <div
          class="flex items-center gap-2.25 text-[17px] font-[740] tracking-[-0.035em]"
        >
          <img
            :src="toolkitIcon"
            alt=""
            width="26"
            height="26"
          />
          {{ t('name') }}
          <span
            class="ml-auto rounded-xl bg-hover px-2.25 py-0.75 text-[12px] font-[550] tracking-normal text-muted"
            >{{ t('demo.badge') }}</span
          >
        </div>
        <fieldset :disabled="isPending">
          <Tabs
            @update:model-value="selectMode"
            :model-value="mode"
          >
            <TabsList
              :aria-label="t('demo.badge')"
              class="relative -mx-3.5 mt-2.5 mb-3 size-auto gap-0 border-b border-line md:-mx-4.5"
            >
              <TabsTrigger
                v-for="item in DEMO_MODES"
                :key="item"
                :value="item"
                :disabled="isPending"
                class="h-auto min-w-0 flex-1 px-1 whitespace-normal border-b-3 py-3 text-[13px] font-semibold text-muted hover:bg-hover data-[state=active]:border-brand data-[state=active]:text-ink"
                >{{ t(`demo.${item}`) }}</TabsTrigger
              >
            </TabsList>
            <TabsContent
              value="layout"
              class="grid gap-1"
            >
              <RadioGroup
                @update:model-value="isExpanded = false"
                v-model="readStyle"
                :aria-label="t('demo.layout')"
                class="gap-1"
              >
                <Label
                  v-for="style in READ_STYLES"
                  :key="style"
                  class="demo-option leading-normal"
                >
                  <RadioGroupItem :value="style" />
                  {{ t(`demo.${style}`) }}
                </Label>
              </RadioGroup>
              <Label class="demo-option leading-normal">
                <Checkbox v-model="hideViews" />
                {{ t('demo.views') }}
              </Label>
            </TabsContent>
            <TabsContent value="batch"
              ><CheckboxGroup
                @update:model-value="isComplete = false"
                v-model="selection"
                :aria-label="t('demo.batch')"
                :disabled="isPending"
                class="grid gap-1 motion-safe:animate-enter motion-safe:[animation-duration:0.22s]"
              >
                <Label
                  v-for="item in media"
                  :key="item.id"
                  class="demo-option leading-normal"
                >
                  <Checkbox :value="item.id" />
                  <img
                    :src="`/landing/${item.image}.webp`"
                    width="42"
                    height="28"
                    class="h-7 rounded-[5px] object-cover"
                    alt=""
                  />
                  {{ item.label }}
                  <small class="ml-auto text-[12px] font-[450] text-muted">{{
                    item.format
                  }}</small>
                </Label>
              </CheckboxGroup></TabsContent
            >
            <TabsContent value="quality"
              ><RadioGroup
                @update:model-value="isComplete = false"
                v-model="quality"
                :aria-label="t('demo.quality')"
                :disabled="isPending"
                class="grid gap-1 motion-safe:animate-enter motion-safe:[animation-duration:0.22s]"
              >
                <Label
                  v-for="option in qualities"
                  :key="option.label"
                  class="demo-option leading-normal"
                >
                  <RadioGroupItem :value="option.label" />
                  {{ option.label }}
                  <em
                    v-if="option === qualities[0]"
                    class="text-[11px] text-accent not-italic"
                    >{{ t('demo.best') }}</em
                  >
                  <small class="ml-auto text-[12px] font-[450] text-muted"
                    >MP4 · {{ option.size }}</small
                  >
                </Label>
              </RadioGroup>
            </TabsContent></Tabs
          >
        </fieldset>
        <Button
          @click="toggleDemo"
          :class="{
            'bg-[#385b72] before:absolute before:inset-0 before:-z-10 before:origin-left before:bg-download motion-safe:before:animate-progress':
              isPending,
            'bg-[#008058]': isComplete,
            'bg-download disabled:opacity-50': !isPending && !isComplete,
          }"
          :disabled="isPending || (mode === 'batch' && !selection.length)"
          :aria-label="isComplete ? t('demo.reset') : undefined"
          :title="isComplete ? t('demo.reset') : t('demo.name')"
          variant="ghost"
          class="relative isolate mt-3.5 hover:text-white flex h-10.5 w-full items-center justify-center gap-2 overflow-hidden rounded-full font-bold text-white enabled:hover:bg-[#076ab0]"
          aria-live="polite"
        >
          <template v-if="mode === 'layout'"
            ><RotateCcw :size="16" />{{ t('demo.restore') }}</template
          >
          <template v-else-if="isComplete"
            ><Check :size="18" /> {{ t('demo.done') }} <RotateCcw :size="14"
          /></template>
          <template v-else-if="isPending">{{ t('demo.saving') }}</template>
          <template v-else
            ><Download :size="18" /> {{ t('demo.save') }}
            {{ mode === 'batch' ? `(${selection.length})` : '' }}</template
          >
        </Button>
      </div>
    </Transition>
  </section>
</template>
