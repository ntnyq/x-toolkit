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

/**
 * Completes the preview locally after the 1.5 second progress animation.
 */
const { start, isPending } = useTimeoutFn(completeDemo, 1500, {
  immediate: false,
})

/**
 * Labels for the post and download panel follow the selected language.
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
 * Whether the panel lists media from several posts.
 */
const isBatch = shallowRef(false)
/**
 * Resolution shared by the video and batch previews.
 */
const quality = shallowRef('1080p')
/**
 * Sample media IDs included in the batch.
 */
const selection = shallowRef(['video', 'photo'])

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
 * @param batch - Whether to list selectable media across posts.
 */
function selectMode(batch: boolean) {
  isBatch.value = batch
  isComplete.value = false
}

/**
 * Runs or resets the preview without requesting a real download.
 */
function toggleDemo() {
  if (isComplete.value) {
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
      class="demo-card min-w-0 pb-1.75 motion-safe:animate-enter md:w-131 md:max-w-[calc(100%-340px)] md:px-5 md:pt-4.5 md:pb-2.5 motion-safe:md:transition-[margin-right,background-color,border-color] motion-safe:md:duration-350"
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
        <span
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
        <button
          @click="isOpen = !isOpen"
          :aria-label="t('demo.panel')"
          :title="t('demo.panel')"
          :aria-expanded="isOpen"
          type="button"
          aria-controls="preview"
          class="grid size-9.5 place-items-center rounded-full bg-tint text-brand hover:bg-brand hover:text-white motion-safe:animate-highlight"
        >
          <Download :size="21" />
        </button>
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
        <fieldset
          @change="isComplete = false"
          :disabled="isPending"
        >
          <div
            class="relative -mx-3.5 mt-2.5 mb-3 flex border-b border-line md:-mx-4.5"
          >
            <button
              @click="selectMode(false)"
              :aria-pressed="!isBatch"
              class="w-1/2 py-3 text-[14px] font-semibold text-muted hover:bg-hover aria-pressed:font-[720] aria-pressed:text-ink"
              type="button"
            >
              {{ t('demo.quality') }}
            </button>
            <button
              @click="selectMode(true)"
              :aria-pressed="isBatch"
              class="w-1/2 py-3 text-[14px] font-semibold text-muted hover:bg-hover aria-pressed:font-[720] aria-pressed:text-ink"
              type="button"
            >
              {{ t('demo.batch') }}
            </button>
            <span
              :class="{ 'translate-x-full': isBatch }"
              class="absolute -bottom-px left-0 h-1 w-1/2 bg-brand [clip-path:inset(0_22%_round_4px)] motion-safe:transition-transform motion-safe:duration-240"
            />
          </div>
          <div
            v-if="isBatch"
            class="grid gap-1 motion-safe:animate-enter motion-safe:[animation-duration:0.22s]"
          >
            <label
              v-for="item in media"
              :key="item.id"
              class="demo-option"
            >
              <input
                v-model="selection"
                :value="item.id"
                class="size-4.25 cursor-inherit accent-brand"
                type="checkbox"
              />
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
            </label>
          </div>
          <div
            v-else
            class="grid gap-1 motion-safe:animate-enter motion-safe:[animation-duration:0.22s]"
          >
            <label
              v-for="option in qualities"
              :key="option.label"
              class="demo-option"
            >
              <input
                v-model="quality"
                :value="option.label"
                class="size-4.25 cursor-inherit accent-brand"
                type="radio"
                name="quality"
              />
              {{ option.label }}
              <em
                v-if="option === qualities[0]"
                class="text-[11px] text-accent not-italic"
                >{{ t('demo.best') }}</em
              >
              <small class="ml-auto text-[12px] font-[450] text-muted"
                >MP4 · {{ option.size }}</small
              >
            </label>
          </div>
        </fieldset>
        <button
          @click="toggleDemo"
          :class="{
            'bg-[#385b72] before:absolute before:inset-0 before:-z-10 before:origin-left before:bg-download motion-safe:before:animate-progress':
              isPending,
            'bg-[#008058]': isComplete,
            'bg-download disabled:opacity-50': !isPending && !isComplete,
          }"
          :disabled="isPending || (isBatch && !selection.length)"
          :aria-label="isComplete ? t('demo.reset') : undefined"
          :title="isComplete ? t('demo.reset') : t('demo.name')"
          type="button"
          class="relative isolate mt-3.5 flex h-10.5 w-full items-center justify-center gap-2 overflow-hidden rounded-full font-bold text-white enabled:hover:bg-[#076ab0]"
          aria-live="polite"
        >
          <template v-if="isComplete"
            ><Check :size="18" /> {{ t('demo.done') }} <RotateCcw :size="14"
          /></template>
          <template v-else-if="isPending">{{ t('demo.saving') }}</template>
          <template v-else
            ><Download :size="18" /> {{ t('demo.save') }}
            {{ isBatch ? `(${selection.length})` : '' }}</template
          >
        </button>
      </div>
    </Transition>
  </section>
</template>
