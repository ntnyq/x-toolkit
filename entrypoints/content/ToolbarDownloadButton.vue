<script lang="ts" setup>
import { useTimeoutFn } from '@vueuse/core'
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import { useTheme } from '~/composables/useTheme'
import DuplicateDownloadNotice from '~/features/downloads/DuplicateDownloadNotice.vue'
import { useDownloadSubmission } from '~/features/downloads/useDownloadSubmission'
import { createQuickDownloadRequests } from '~/features/media-selection/selection'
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

const pageTheme = usePageTheme()
const { themeStyle } = useTheme()
const {
  isPending,
  requestError,
  submit,
  duplicateRequests,
  confirmDuplicates,
  dismissDuplicates,
} = useDownloadSubmission(() => (props.post ? [props.post] : []))

const { start: openPanelLater, stop: cancelPanelOpen } = useTimeoutFn(
  () => emit('open'),
  400,
  { immediate: false },
)

const highestQualityRequests = computed(() =>
  createQuickDownloadRequests(props.post, 'highest'),
)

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

async function handleDoubleClick(event: MouseEvent) {
  cancelPanelOpen()

  if (!event.isTrusted || isPending.value) {
    return
  }

  if (!highestQualityRequests.value.length) {
    emit('open')

    return
  }

  await submit(highestQualityRequests.value)
}

function confirmDuplicate(event: MouseEvent) {
  if (event.isTrusted) {
    return confirmDuplicates()
  }
}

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
    :style="themeStyle"
    :data-xvd-theme="pageTheme"
    class="relative text-foreground font-sans"
  >
    <IconButton
      @click.stop.prevent="handleClick"
      @dblclick.stop.prevent="handleDoubleClick"
      :label="i18n.t('download.toolbarHint')"
      :disabled="isPending"
      :aria-busy="isPending"
      icon="download"
      class="rounded-full [&_svg]:size-5 hover:bg-[#1d9bf0]/10 hover:text-[#1d9bf0] dark:hover:bg-[#1d9bf0]/10"
    />
    <div
      @click.stop
      @dblclick.stop
      v-if="duplicateRequests.length || requestError"
      class="absolute top-full right-0 z-20 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-background p-2 shadow-sm"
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
    </div>
  </div>
</template>
