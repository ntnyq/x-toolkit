<script lang="ts" setup>
import { i18n } from '#i18n'
import { Alert } from '~/components/ui/alert'
import { Button } from '~/components/ui/button'

defineProps<{
  /**
   * Completed downloads awaiting an explicit repeat-download choice.
   */
  count: number
  /**
   * Whether another download submission is in progress.
   */
  disabled: boolean
}>()

/**
 * Requests a repeat download with the original click or dismisses the notice.
 */
const emit = defineEmits<{
  confirm: [event: MouseEvent]
  dismiss: []
}>()
</script>

<template>
  <Alert
    v-if="count"
    role="status"
    class="my-3 block rounded-xl bg-secondary p-3 text-sm space-y-3"
  >
    <p>{{ i18n.t('download.duplicateNotice', [count]) }}</p>
    <div class="flex flex-wrap gap-3">
      <Button
        @click="emit('confirm', $event)"
        :disabled
        variant="outline"
        type="button"
      >
        {{ i18n.t('download.again') }}
      </Button>
      <Button
        @click="emit('dismiss')"
        :disabled
        variant="link"
        type="button"
      >
        {{ i18n.t('common.dismiss') }}
      </Button>
    </div>
  </Alert>
</template>
