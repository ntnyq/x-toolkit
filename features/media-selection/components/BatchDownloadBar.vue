<script lang="ts" setup>
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { Spinner } from '~/components/ui/spinner'
import { MAX_DOWNLOAD_BATCH_SIZE } from '~/features/downloads/constants'

/**
 * Selection summary and constraints for the footer download action.
 */
interface Props {
  /**
   * Number of checked media items.
   */
  count: number
  /**
   * The footer is the only download action for a single item.
   */
  single: boolean
  /**
   * Action label for the current selection.
   */
  label: string
  /**
   * Prevents an invalid or duplicate submission.
   */
  disabled: boolean
  /**
   * Whether the request is being submitted.
   */
  pending: boolean
  /**
   * Whether each file needs a save dialog.
   */
  saveAs: boolean
  /**
   * Whether the selection exceeds the batch limit.
   */
  overLimit: boolean
}

defineProps<Props>()

/**
 * Passes the original click to the parent for submission.
 */
const emit = defineEmits<{
  download: [event: MouseEvent]
}>()
</script>

<template>
  <footer class="shrink-0 border-t border-border bg-background px-3.5 py-3">
    <div class="flex items-center justify-between gap-3">
      <span
        v-if="!single"
        role="status"
        class="text-xs text-muted-foreground tabular-nums"
        >{{ i18n.t('selection.selected', [count]) }}</span
      >
      <HintTooltip
        :text="count > 1 ? i18n.t('download.selected', [count]) : undefined"
        ><Button
          @click="emit('download', $event)"
          :disabled
          :class="{ 'w-full': single }"
          class="h-8.5 text-[12.5px]"
          ><Spinner v-if="pending" /><UiIcon
            v-else
            name="download"
          />{{ pending ? i18n.t('download.starting') : label }}</Button
        ></HintTooltip
      >
    </div>
    <p
      v-if="overLimit"
      role="alert"
      class="mt-2 text-xs text-destructive"
    >
      {{
        i18n.t('selection.batchLimitExceeded', [MAX_DOWNLOAD_BATCH_SIZE, count])
      }}
    </p>
    <p
      v-if="count > 1 && saveAs"
      class="mt-2 text-xs text-muted-foreground"
    >
      {{ i18n.t('settings.confirmEachSave') }}
    </p>
  </footer>
</template>
