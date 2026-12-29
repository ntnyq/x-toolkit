<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import type { bindProgress } from '../utils/progress'

/**
 * One player binding owns both actions and the expiration timer.
 */
const props = defineProps<{
  /**
   * Live notice for the current media source.
   */
  progress: ReturnType<typeof bindProgress>
}>()

/**
 * Minute and second display, including videos longer than an hour.
 */
const time = computed(() => {
  const seconds = Math.floor(props.progress.notice.value?.time ?? 0)

  return [Math.floor(seconds / 60), seconds % 60]
    .map(value => String(value).padStart(2, '0'))
    .join(':')
})
</script>

<template>
  <div
    v-if="progress.notice.value"
    class="pointer-events-auto absolute bottom-14 inset-x-2 flex w-fit max-w-[95%] flex-wrap items-center gap-1 rounded-md bg-black/85 px-2 py-1 text-xs text-white"
  >
    <span
      v-if="!progress.notice.value.ask"
      role="status"
      >{{ i18n.t('reading.resumed', [time]) }}</span
    >
    <Button
      @click="progress.apply"
      size="sm"
      variant="secondary"
      >{{
        progress.notice.value.ask
          ? i18n.t('reading.continue', [time])
          : i18n.t('reading.restart')
      }}</Button
    >
    <Button
      @click="progress.close"
      :aria-label="i18n.t('player.close')"
      size="sm"
      variant="ghost"
      >×</Button
    >
  </div>
</template>
