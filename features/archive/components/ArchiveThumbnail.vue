<script lang="ts" setup>
import {
  FileText,
  Film,
  Image as ImageIcon,
  ImagePlay,
  Radio,
  Video,
} from '@lucide/vue'
import { useElementVisibility } from '@vueuse/core'
import { MEDIA_KINDS } from '~/constants/media'
import type { ArchiveMediaRecord } from '~/schemas/archive/model'
import type { LocalArchiveData } from '../types'

/**
 * Preview sources and display size for an archive item.
 */
interface Props {
  /**
   * Media for the post or the selected output.
   */
  item?: ArchiveMediaRecord
  /**
   * Validated session image.
   */
  url?: string
  /**
   * Matching local package.
   */
  local?: LocalArchiveData
  /**
   * Load the larger rendition in the preview dialog.
   * @default false
   */
  large?: boolean
}

/**
 * Media identity and remote or local preview inputs.
 */
const props = defineProps<Props>()

/**
 * Element observed to defer loading off-screen previews.
 */
const containerRef = useTemplateRef('containerRef')

/**
 * Starts loading when the thumbnail is within 160 pixels of the viewport.
 */
const visible = useElementVisibility(containerRef, { rootMargin: '160px' })

/**
 * Remote rendition or temporary local object URL, empty for a placeholder.
 */
const src = shallowRef('')

/**
 * Prefers a poster in the grid and the actual attachment in the dialog.
 */
const entry = computed(() => {
  const item = props.item

  if (!item || !props.local) {
    return
  }

  const entries = props.local.attachments
  const key = `${item.postId}:${item.index}:`

  if (props.large) {
    return entries.get(key + item.format) ?? entries.get(`${key}poster`)
  }

  return (
    entries.get(
      key
        + (item.format === MEDIA_KINDS.photo
          ? MEDIA_KINDS.photo
          : MEDIA_KINDS.poster),
    ) ?? entries.get(key + item.format)
  )
})
/**
 * Whether the local attachment should use the video player.
 */
const isVideo = computed(() => /\.mp4$/i.test(entry.value?.name ?? ''))

/**
 * Fallback icons for media without a loadable preview.
 */
const ICONS = {
  photo: ImageIcon,
  video: Video,
  animated_gif: ImagePlay,
  replay: Radio,
  poster: Film,
}

watch(
  [visible, entry, () => props.url],
  async ([show, file, url], _, cleanup) => {
    let isDisposed = false
    let blob = ''

    cleanup(() => {
      isDisposed = true

      if (blob) {
        URL.revokeObjectURL(blob)
      }
    })
    src.value = ''

    if (!show) {
      return
    }

    if (url) {
      src.value = url.replace('name=orig', () =>
        props.large ? 'name=large' : 'name=small',
      )

      return
    }

    // Keep local videos and files over 12 MiB out of the thumbnail grid.
    if (
      !file
      || (!props.large && (isVideo.value || file.size > 12 * 1024 * 1024))
    ) {
      return
    }

    try {
      const data = await file.read()

      if (isDisposed) {
        return
      }

      blob = URL.createObjectURL(data)
      src.value = blob
    } catch {
      // A missing or damaged attachment still has a type placeholder.
    }
  },
  { immediate: true },
)
</script>

<template>
  <span
    ref="containerRef"
    :class="{ 'min-h-32': large }"
    class="grid size-full min-h-0 place-items-center overflow-hidden text-muted-foreground"
  >
    <video
      @error="src = ''"
      v-if="src && isVideo"
      :src
      class="max-h-[55dvh]"
      controls
    />
    <img
      @error="src = ''"
      v-else-if="src"
      :src
      :class="large ? 'big' : 'size-full object-cover'"
      referrerpolicy="no-referrer"
      alt=""
    />
    <component
      v-else
      :is="item ? ICONS[item.format] : FileText"
      class="size-6"
    />
  </span>
</template>
