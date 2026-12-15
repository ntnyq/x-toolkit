<script lang="ts" setup>
import { i18n } from '#i18n'
import IconButton from '~/components/shared/IconButton.vue'
import { Button } from '~/components/ui/button'
import { useTheme } from '~/composables/useTheme'
import DuplicateDownloadNotice from '~/features/downloads/DuplicateDownloadNotice.vue'
import { useDownloadSubmission } from '~/features/downloads/useDownloadSubmission'
import { createQuickDownloadRequests } from '~/features/media-selection/selection'
import { useDownloadPreferences } from '~/features/preferences/useDownloadPreferences'
import { usePageTheme } from './usePageTheme'
import type { MediaPost } from '~/types/video'

const props = defineProps<{
  /**
   * Captured post for the inline button, when its media data is available.
   */
  post?: MediaPost
}>()

const emit = defineEmits<{
  open: []
}>()

const { preferences, isReady, preferenceError } = useDownloadPreferences()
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

const quickRequests = computed(() =>
  createQuickDownloadRequests(props.post, preferences.value.quality),
)
const quickLabel = computed(() => {
  if (props.post?.broadcastId) {
    return i18n.t('replay.download')
  }

  if (
    quickRequests.value.length === 1
    && quickRequests.value[0]?.kind === 'photo'
  ) {
    return i18n.t('image.download')
  }

  if (
    quickRequests.value.length === 1
    && quickRequests.value[0]?.kind === 'animated_gif'
  ) {
    return i18n.t(
      preferences.value.gifDownloadFormat === 'gif'
        ? 'gif.downloadGif'
        : 'gif.downloadMp4',
    )
  }

  return quickRequests.value.length === 1
    ? i18n.t('download.label')
    : quickRequests.value.length > 1
      ? i18n.t('selection.videos')
      : i18n.t('page.detect')
})

async function handleQuickDownload(event: MouseEvent) {
  if (!event.isTrusted || isPending.value) {
    return
  }

  const request = quickRequests.value[0]

  if (!props.post || quickRequests.value.length !== 1 || !request) {
    emit('open')

    return
  }

  await submit(request)
}

async function confirmDuplicate(event: MouseEvent) {
  if (event.isTrusted) {
    await confirmDuplicates()
  }
}
</script>

<template>
  <div
    :style="themeStyle"
    :data-xvd-theme="pageTheme"
    class="px-1 py-2 text-foreground font-sans"
  >
    <div class="inline-flex max-w-full items-stretch gap-0.5 align-middle">
      <Button
        @click.stop.prevent="handleQuickDownload"
        :disabled="!isReady || isPending"
        variant="ghost"
        size="sm"
        type="button"
        class="h-auto min-h-8 min-w-0 shrink rounded-full py-1.5 text-left text-[13px] font-normal whitespace-normal text-muted-foreground hover:bg-[#1d9bf0]/10 hover:text-[#1d9bf0] dark:hover:bg-[#1d9bf0]/10"
      >
        <UiIcon
          name="download"
          class="size-4"
        />{{ isPending ? i18n.t('download.starting') : quickLabel }}
      </Button>
      <IconButton
        @click.stop.prevent="emit('open')"
        :label="i18n.t('panel.qualityAndProgress')"
        icon="chevronDown"
        class="h-auto rounded-full hover:bg-[#1d9bf0]/10 hover:text-[#1d9bf0] dark:hover:bg-[#1d9bf0]/10"
      />
    </div>
    <DuplicateDownloadNotice
      @confirm="confirmDuplicate"
      @dismiss="dismissDuplicates"
      :count="duplicateRequests.length"
      :disabled="isPending"
    />
    <p
      v-if="requestError || preferenceError"
      role="status"
      class="mt-2 text-xs text-destructive"
    >
      {{ preferenceError || requestError }}
    </p>
  </div>
</template>
