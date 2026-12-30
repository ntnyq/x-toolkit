<script lang="ts" setup>
import { useObjectUrl, usePreferredReducedMotion } from '@vueuse/core'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { readImage } from '../utils/library'

/**
 * The parent keys each preview by the immutable original digest.
 */
const props = defineProps<{
  /**
   * Original image digest.
   */
  hash: string
  /**
   * Accessible image description.
   */
  name: string
  /**
   * Fetch full resolution only for the open editor.
   */
  full?: boolean
  /**
   * Show playback controls for verified multi-frame originals.
   */
  gifFrames?: number
}>()

/**
 * Respect reduced motion when opening the full GIF.
 */
const motion = usePreferredReducedMotion()

/**
 * Load only one rendition at a time, switching to a still when stopped.
 */
const isPlaying = ref(motion.value !== 'reduce')
/**
 * Release the preview URL automatically when the card unmounts.
 */
const image = shallowRef<Blob>()

/**
 * A temporary URL scoped to this preview.
 */
const url = useObjectUrl(image)

watchEffect(async cleanup => {
  let isStale = false

  cleanup(() => {
    isStale = true
  })
  const shouldLoadOriginal =
    props.full && ((props.gifFrames ?? 0) <= 1 || isPlaying.value)
  const blob = await readImage(
    props.hash,
    shouldLoadOriginal ? 'originals' : 'thumbnails',
  ).catch(() => undefined)

  if (!isStale) {
    image.value = blob
  }
})
</script>

<template>
  <div class="relative size-full min-h-0 min-w-0">
    <img
      v-if="url"
      :src="url"
      :alt="name"
      class="size-full object-contain"
    />
    <UiIcon
      v-else
      name="imageOff"
      class="text-muted-foreground"
    />
    <Button
      @click="isPlaying = !isPlaying"
      v-if="full && gifFrames && gifFrames > 1"
      type="button"
      variant="secondary"
      size="sm"
      class="absolute bottom-2 left-2"
      >{{
        isPlaying ? i18n.t('memes.stopGif') : i18n.t('memes.playGif')
      }}</Button
    >
  </div>
</template>
