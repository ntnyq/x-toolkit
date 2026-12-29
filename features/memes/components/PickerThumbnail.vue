<script lang="ts" setup>
import { useObjectUrl } from '@vueuse/core'
import { readRendition } from '../utils/picker'
import GifBadge from './GifBadge.vue'

/**
 * Each thumbnail is keyed by digest and released with its result page.
 */
const props = defineProps<{
  /**
   * Digest of the visible local image.
   */
  hash: string
  /**
   * GIF previews remain static until opened in the library.
   */
  gifFrames?: number
}>()

/**
 * The preview remains empty if the item was removed in another tab.
 */
const preview = shallowRef<File>()

/**
 * Revoke blob URLs when search or pagination replaces the grid.
 */
const url = useObjectUrl(preview)

onMounted(async () => {
  preview.value = await readRendition(props.hash, false).catch(() => undefined)
})
</script>

<template>
  <img
    v-if="url"
    :src="url"
    alt=""
    class="size-full object-contain"
    draggable="false"
  />
  <GifBadge v-if="gifFrames" />
</template>
