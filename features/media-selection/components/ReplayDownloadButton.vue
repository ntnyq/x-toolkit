<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { REPLAY_MESSAGES } from '~/schemas/replay/messageTypes'
import { useOpenHlsTask } from '../composables/useOpenHlsTask'

/**
 * Broadcast identity for the replay action.
 */
const props = defineProps<{
  /**
   * Captured broadcast identifier used to locate the replay on the source tab.
   */
  broadcastId: string
}>()

/**
 * Request state for opening the replay task page.
 */
const { isPending, hasError, openTask } = useOpenHlsTask()

/**
 * Forwards the click and captured broadcast ID to the task opener.
 *
 * @param event - Click that initiated the replay download.
 */
function openReplay(event: MouseEvent) {
  return openTask(event, {
    type: REPLAY_MESSAGES.openBroadcastReplay,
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
