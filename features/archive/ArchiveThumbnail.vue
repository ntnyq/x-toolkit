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
import type { Media } from '~/schemas/archive/model'
import type { LocalData } from './sources/localArchive'

interface Props {
  /** Media for the post or the selected output. */
  item?: Media
  /** Validated session image. */
  url?: string
  /** Matching local package. */
  local?: LocalData
  /** Load the larger rendition in the preview dialog. */
  large?: boolean
}

const props = defineProps<Props>()

const containerRef = useTemplateRef('containerRef')

const visible = useElementVisibility(containerRef, { rootMargin: '160px' })

const src = shallowRef('')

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
    entries.get(key + (item.format === 'photo' ? 'photo' : 'poster'))
    ?? entries.get(key + item.format)
  )
})
const video = computed(() => /\.mp4$/i.test(entry.value?.name ?? ''))

const icons = {
  photo: ImageIcon,
  video: Video,
  animated_gif: ImagePlay,
  replay: Radio,
  poster: Film,
}

watch(
  [visible, entry, () => props.url],
  async ([show, file, url], _, cleanup) => {
    let disposed = false
    let blob = ''

    cleanup(() => {
      disposed = true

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

    if (
      !file
      || (!props.large && (video.value || file.size > 12 * 1024 * 1024))
    ) {
      return
    }

    try {
      const data = await file.read()

      if (disposed) {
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
      v-if="src && video"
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
      :is="item ? icons[item.format] : FileText"
      class="size-6"
    />
  </span>
</template>
