<script lang="ts" setup>
import { useEventListener, useTimeoutFn } from '@vueuse/core'
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '~/components/ui/popover'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import { DuplicateDownloadNotice } from '~/features/downloads'
import { useQuickDownload } from '~/features/media-selection'
import { QUICK_DOWNLOAD_MODES } from '~/features/media-selection/constants'
import { useDownloadPreferences } from '~/features/preferences'
import { usePageTheme } from './usePageTheme'
import type { MediaPost } from '~/types/video'

const props = defineProps<{
  /**
   * Captured media associated with the surrounding post.
   */
  post?: MediaPost
}>()

const emit = defineEmits<{
  open: []
}>()

/**
 * Each toolbar button owns a separate shadow root in its post.
 */
const overlayRef = useTemplateRef('overlayRef')

provideOverlayTarget(overlayRef)

const pageTheme = usePageTheme()
const { themeStyle } = useTheme()
/**
 * Shared settings reflect changes made while the timeline stays open.
 */
const { preferences, isReady } = useDownloadPreferences()
const {
  isPending,
  requestError,
  submitQuickDownload,
  quickRequests,
  duplicateRequests,
  confirmDuplicates,
  dismissDuplicates,
} = useQuickDownload({
  getPost: () => props.post,
  getQuality: () => 'highest',
})

const { start: openPanelLater, stop: cancelPanelOpen } = useTimeoutFn(
  () => emit('open'),
  400,
  { immediate: false },
)

/**
 * Opens only for submission feedback so the trigger keeps its single and double clicks.
 */
const hasNotice = computed(
  () => !!(duplicateRequests.value.length || requestError.value),
)

/**
 * Clears duplicate and error feedback together on Escape or outside interaction.
 */
function dismissNotice() {
  dismissDuplicates()
  requestError.value = ''
}

function handleClick(event: MouseEvent) {
  cancelPanelOpen()

  if (!event.isTrusted || isPending.value) {
    return
  }

  if (event.detail === 0) {
    emit('open')
  } else if (event.detail === 1) {
    openPanelLater()
  }
}

/**
 * Downloads the preferred media or opens the panel if the selection is not ready.
 *
 * @param event - Toolbar double-click checked for a trusted user gesture.
 */
async function handleDoubleClick(event: MouseEvent) {
  cancelPanelOpen()

  if (!event.isTrusted || isPending.value) {
    return
  }

  if (!isReady.value || !quickRequests.value.length) {
    emit('open')

    return
  }

  await submitQuickDownload(
    QUICK_DOWNLOAD_MODES.batch,
    preferences.value.mixedMediaPriority,
  )
}

function confirmDuplicate(event: MouseEvent) {
  if (event.isTrusted) {
    return confirmDuplicates()
  }
}

// Reka defers outside detection past the opening pointer event. Toolbar feedback
// opens asynchronously, so the very next press can already be an outside press.
watch(hasNotice, (visible, _, cleanup) => {
  const surface = overlayRef.value

  if (visible && surface) {
    cleanup(
      useEventListener(
        surface.ownerDocument,
        'pointerdown',
        event => {
          if (!event.composedPath().includes(surface)) {
            dismissNotice()
          }
        },
        { capture: true, once: true },
      ),
    )
  }
})

watch(
  () => props.post?.id,
  () => {
    cancelPanelOpen()
  },
  { flush: 'sync' },
)
</script>

<template>
  <div
    ref="overlayRef"
    :style="themeStyle"
    :data-xtk-theme="pageTheme"
    class="relative text-foreground font-sans"
  >
    <Popover
      @update:open="!$event && dismissNotice()"
      :open="hasNotice"
    >
      <PopoverTrigger as-child>
        <IconButton
          @click.stop.prevent="handleClick"
          @dblclick.stop.prevent="handleDoubleClick"
          :label="i18n.t('download.toolbarHint')"
          :disabled="isPending"
          :aria-busy="isPending"
          icon="download"
          class="rounded-full [&_svg]:size-5 hover:bg-[#1d9bf0]/10 hover:text-[#1d9bf0] dark:hover:bg-[#1d9bf0]/10"
        />
      </PopoverTrigger>
      <PopoverContent
        @click.stop
        @dblclick.stop
        :aria-label="i18n.t('download.toolbarHint')"
        align="end"
        class="w-64 max-w-[calc(100vw-2rem)] rounded-lg p-2 wrap-anywhere"
      >
        <DuplicateDownloadNotice
          @confirm="confirmDuplicate"
          @dismiss="dismissDuplicates"
          :count="duplicateRequests.length"
          :disabled="isPending"
        />
        <p
          v-if="requestError"
          role="status"
          class="text-xs text-destructive"
        >
          {{ requestError }}
        </p>
      </PopoverContent>
    </Popover>
  </div>
</template>
