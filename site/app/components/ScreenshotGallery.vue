<script lang="ts" setup>
import { Play, X } from '@lucide/vue'
import { useMediaQuery } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from '#imports'
import { Button } from '../../../components/ui/button'
import {
  ToggleGroup,
  ToggleGroupItem,
} from '../../../components/ui/toggle-group'
import { resolveSiteLocale } from '../../../constants/languages'
import { GALLERY_SCREENSHOTS } from '../previews'
import type { GalleryScreenshot } from '../previews'

/**
 * Use the current website language for both labels and images.
 */
const { locale, t } = useI18n()

/**
 * Match the site's md breakpoint when choosing the arrow key axis.
 */
const isVertical = useMediaQuery('(min-width: 47.5625rem)')

/**
 * Retain the selected feature across language changes.
 */
const activeScreenshot = shallowRef<GalleryScreenshot>(GALLERY_SCREENSHOTS[0])

/**
 * Keep the player unmounted until the visitor requests the current language.
 */
const isVideoVisible = shallowRef(false)

/**
 * The website uses a shorter Simplified Chinese locale code than the extension.
 */
const screenshotDirectory = computed(
  () => `/screenshots/${resolveSiteLocale(locale.value)}`,
)

/**
 * Preserve the last screenshot when closing the video or changing languages.
 */
const screenshotUrl = computed(
  () => `${screenshotDirectory.value}/${activeScreenshot.value[0]}.webp`,
)

/**
 * Stop playback even when returning to the previously selected screenshot.
 * @param name - Screenshot basename selected in the gallery.
 */
function selectScreenshot(name: string) {
  const screenshot = GALLERY_SCREENSHOTS.find(item => item[0] === name)

  if (!screenshot) {
    return
  }

  activeScreenshot.value = screenshot
  isVideoVisible.value = false
}

watch(locale, () => {
  isVideoVisible.value = false
})
</script>

<template>
  <section class="page-width py-9 max-sm:w-[86%] sm:py-13">
    <h2 class="section-title">{{ t('gallery.title') }}</h2>
    <div
      class="mx-auto grid max-w-250 items-center gap-5 md:grid-cols-[14rem_1fr] md:gap-10"
    >
      <div class="flex flex-wrap justify-center gap-2 md:flex-col">
        <Button
          @click="isVideoVisible = !isVideoVisible"
          :aria-pressed="isVideoVisible"
          class="h-auto max-w-full whitespace-normal rounded-full bg-download px-4 py-2 text-sm font-semibold text-white hover:bg-[#076ab0] max-md:mx-auto max-md:mb-2 max-md:basis-full md:mb-3 md:py-3 md:text-base"
        >
          <X
            v-if="isVideoVisible"
            class="size-4.5"
          />
          <Play
            v-else
            fill="currentColor"
          />
          {{ t(isVideoVisible ? 'gallery.close' : 'gallery.play') }}
        </Button>
        <ToggleGroup
          @update:model-value="selectScreenshot"
          :aria-label="t('gallery.title')"
          :orientation="isVertical ? 'vertical' : 'horizontal'"
          :model-value="isVideoVisible ? '' : activeScreenshot[0]"
          class="justify-center gap-2 bg-transparent p-0 md:items-stretch"
          wrap
        >
          <ToggleGroupItem
            v-for="screenshot in GALLERY_SCREENSHOTS"
            :key="screenshot[0]"
            :value="screenshot[0]"
            class="h-auto max-w-full justify-start whitespace-normal rounded-xl dark:hover:bg-hover px-3 py-2 text-left text-sm font-semibold text-muted hover:bg-hover aria-pressed:shadow-none aria-pressed:bg-tint aria-pressed:text-accent md:px-5 md:py-3 md:text-base"
          >
            {{ t(screenshot[1]) }}
          </ToggleGroupItem></ToggleGroup
        >
      </div>
      <video
        v-if="isVideoVisible"
        :src="`${screenshotDirectory}/demo.mp4`"
        :aria-label="t('gallery.video')"
        class="aspect-[1.1] w-full min-w-0 rounded-3xl bg-black shadow-panel"
        controls
        playsinline
        autoplay
      />
      <a
        v-else
        :href="screenshotUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="grid aspect-[1.1] min-w-0 cursor-zoom-in place-items-center rounded-3xl bg-hover p-3 md:p-6"
      >
        <img
          :src="screenshotUrl"
          :alt="`${t(activeScreenshot[1])} · ${t('gallery.full')}`"
          loading="lazy"
          class="max-h-full min-h-0 w-full rounded-xl object-contain shadow-panel"
        />
      </a>
    </div>
  </section>
</template>
