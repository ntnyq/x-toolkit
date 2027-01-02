<script lang="ts" setup>
import { Download } from '@lucide/vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { IMAGE_PERMISSION } from '~/features/file-jobs/constants'
import { clearAvatars, loadAvatars } from '../utils/avatars'
import { downloadCircle, drawCircle, getPreviewSize } from '../utils/render'
import type { CirclePicture } from '../types'

/**
 * Snapshot shared with the accessible ranking.
 */
const props = defineProps<{
  /**
   * Visible participants and presentation settings.
   */
  picture: CirclePicture
  /**
   * Decoded portraits retained by the page across ranking queries.
   */
  avatars: Map<string, ImageBitmap>
  /**
   * PNG side length in pixels.
   */
  size: number
  /**
   * Filename derived from the current local dates.
   */
  filename: string
}>()

/**
 * Forward clicks on non-owner circles to the ranking.
 */
const emit = defineEmits<{
  select: [id: string]
}>()

/**
 * Give brief tab switches time to reuse the preview.
 */
const AVATAR_IDLE_MS = 60000

/**
 * Preview target, independent of export resolution.
 */
const canvasRef = useTemplateRef('canvasRef')

/**
 * Whether optional image host access has been granted.
 */
const hasAccess = shallowRef<boolean>()
/**
 * Settled images including missing addresses.
 */
const settledAvatarCount = shallowRef(0)
/**
 * Number of visible placeholders after the last pass.
 */
const missingAvatarCount = shallowRef(0)
/**
 * Whether a PNG is being encoded.
 */
const isSaving = shallowRef(false)
/**
 * Localized permission or encoding failure.
 */
const failure = shallowRef<'errors.actionFailed' | 'circle.exportError'>()

/**
 * Suspend decoding after a minute in a background tab, then reload on visibility.
 */
const suspended = shallowRef(false)

/**
 * Stable account cache shared with subsequent previews.
 */
const images = props.avatars
/**
 * Coordinates of the most recently painted snapshot.
 */
let points: ReturnType<typeof drawCircle> = []

/**
 * Reuse the latest images when only the background or footer changes.
 */
function paint() {
  const canvas = canvasRef.value

  if (!canvas || suspended.value) {
    return
  }

  const size = getPreviewSize(
    canvas.getBoundingClientRect().width,
    window.devicePixelRatio,
  )

  if (canvas.width !== size) {
    canvas.width = canvas.height = size
  }

  points = drawCircle(canvas, props.picture, images)
}

/**
 * Request access directly from a user gesture.
 */
async function requestAccess() {
  try {
    hasAccess.value = await browser.permissions.request(IMAGE_PERMISSION)

    if (!hasAccess.value) {
      failure.value = 'errors.actionFailed'
    }
  } catch {
    failure.value = 'errors.actionFailed'
  }
}

/**
 * Resolve canvas clicks without introducing a thousand tab stops.
 * @param event - Pointer in the displayed square.
 */
function handleClick(event: MouseEvent) {
  const rect = canvasRef.value!.getBoundingClientRect()
  const index = points.findIndex(
    point =>
      Math.hypot(
        (event.clientX - rect.left) / rect.width - point.x,
        (event.clientY - rect.top) / rect.height - point.y,
      ) <= point.radius,
  )

  if (index > 0) {
    emit('select', props.picture.profiles[index]!.userId)
  }
}

/**
 * Encode only after all portraits have settled.
 */
async function save() {
  isSaving.value = true
  failure.value = undefined

  try {
    await downloadCircle(props.picture, images, props.size, props.filename)
  } catch {
    failure.value = 'circle.exportError'
  } finally {
    isSaving.value = false
  }
}

watch(
  [() => props.picture.profiles, hasAccess, canvasRef, suspended],
  async ([profiles, allowed, target, isSuspended], _, onCleanup) => {
    if (isSuspended) {
      if (target) {
        target.width = target.height = 1
      }

      points = []
      clearAvatars(images)
      settledAvatarCount.value = 0

      return
    }

    if (!target || allowed === undefined) {
      return
    }

    const controller = new AbortController()
    let frame = 0

    onCleanup(() => {
      controller.abort()
      cancelAnimationFrame(frame)
    })
    failure.value = undefined
    settledAvatarCount.value = 0
    missingAvatarCount.value = 0

    if (allowed) {
      await loadAvatars(profiles, controller.signal, images, () => {
        settledAvatarCount.value++

        if (!frame) {
          frame = requestAnimationFrame(() => {
            frame = 0
            paint()
          })
        }
      })

      if (controller.signal.aborted) {
        return
      }
    } else {
      clearAvatars(images)
      settledAvatarCount.value = profiles.length
    }

    missingAvatarCount.value = profiles.length - images.size
    paint()
  },
  { flush: 'post' },
)
watch(
  () => props.picture,
  () => {
    paint()
  },
)

onMounted(() => {
  const canvas = canvasRef.value!
  const observer = new ResizeObserver(paint)

  observer.observe(canvas)
  // Display density can change without resizing the CSS box.
  let density: MediaQueryList

  function observeDensity() {
    density = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    density.addEventListener('change', onDensityChange, { once: true })
  }

  function onDensityChange() {
    observeDensity()
    paint()
  }

  observeDensity()
  let timer: ReturnType<typeof setTimeout>

  function onVisibilityChange() {
    clearTimeout(timer)

    if (document.hidden) {
      timer = setTimeout(() => {
        suspended.value = true
      }, AVATAR_IDLE_MS)
    } else {
      suspended.value = false
    }
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  onVisibilityChange()
  onScopeDispose(() => {
    observer.disconnect()
    density.removeEventListener('change', onDensityChange)
    canvas.width = canvas.height = 1
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })
})
onMounted(async () => {
  hasAccess.value = await browser.permissions
    .contains(IMAGE_PERMISSION)
    .catch(() => false)
})
</script>

<template>
  <div class="flex flex-1 items-center justify-center p-3">
    <canvas
      @click="handleClick"
      ref="canvasRef"
      :aria-label="i18n.t('circle.preview')"
      :class="{ checker: picture.background === 'transparent' }"
      width="1"
      height="1"
      role="img"
      class="aspect-square h-auto w-full max-w-[min(66vh,720px)] cursor-pointer rounded-lg"
    />
  </div>
  <div class="flex flex-wrap items-center justify-end gap-3 border-t p-4">
    <slot />
    <span
      v-if="failure"
      role="alert"
      class="text-xs text-destructive"
      >{{ i18n.t(failure) }}</span
    >
    <span
      v-if="settledAvatarCount < picture.profiles.length"
      role="status"
      >{{ settledAvatarCount }} / {{ picture.profiles.length }}</span
    >
    <span
      v-else-if="missingAvatarCount"
      class="text-xs text-muted-foreground"
      >{{ i18n.t('circle.missing') }} {{ missingAvatarCount }}</span
    >
    <Button
      @click="requestAccess"
      v-if="hasAccess === false"
      variant="outline"
      >{{ i18n.t('circle.avatars') }}</Button
    >
    <Button
      @click="save"
      :disabled="isSaving || settledAvatarCount < picture.profiles.length"
      ><Download />{{ i18n.t('circle.download') }}</Button
    >
  </div>
</template>

<style scoped>
.checker {
  background: repeating-conic-gradient(#fff 0 25%, #e2e5e9 0 50%) 0/20px 20px;
}
</style>
