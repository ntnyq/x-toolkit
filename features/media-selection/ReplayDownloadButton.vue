<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { useOpenHlsTask } from './useOpenHlsTask'

const props = defineProps<{
  /**
   * Captured broadcast identifier used to locate the replay on the source tab.
   */
  broadcastId: string
}>()

const { isPending, hasError, openTask } = useOpenHlsTask()

function openReplay(event: MouseEvent) {
  return openTask(event, {
    type: 'open-broadcast-replay-v1',
    broadcastId: props.broadcastId,
  })
}
</script>

<template>
  <Button
    @click="openReplay"
    :disabled="isPending"
    variant="outline"
    size="sm"
  >
    <UiIcon name="download" />
    {{ i18n.t('replay.download') }}
  </Button>
  <p
    v-if="hasError"
    role="alert"
    class="mt-2 text-xs text-destructive"
  >
    {{ i18n.t('replay.sourceUnavailable') }}
  </p>
</template>
