<script lang="ts" setup>
import { computed } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Progress } from '~/components/ui/progress'
import { BATCH_ACTIONS } from '../constants/batch'
import { UNFOLLOW_OUTCOMES, UNFOLLOW_SIGNALS } from '../constants/following'
import { getNextUnfollowIndex } from '../schemas/batch'
import type { UnfollowJob } from '../schemas/batch'

/**
 * Render the same confirmed batch in the review dialog and popup.
 */
interface Props {
  /**
   * Latest background state, including any in-flight cancellation.
   */
  batch: UnfollowJob
  /**
   * Localized counts including unconfirmed and skipped outcomes.
   */
  summary: string
  /**
   * Show the heading and details link in the toolbar.
   * @default false
   */
  compact?: boolean
}

/**
 * Use ordered outcomes so a skipped profile still advances progress.
 */
const props = defineProps<Props>()

/**
 * Only explicit user actions may change an existing batch.
 */
const emit = defineEmits<{
  control: [action: (typeof BATCH_ACTIONS)[keyof typeof BATCH_ACTIONS]]
  view: []
}>()

/**
 * Recheck uncertain outcomes before advancing to new targets.
 */
const target = computed(
  () => props.batch.targets[getNextUnfollowIndex(props.batch)],
)
/**
 * Keep progress below 100% until the final outcome arrives.
 */
const percent = computed(() =>
  Math.floor(
    (props.batch.outcomes.filter(
      outcome => outcome !== UNFOLLOW_OUTCOMES.unconfirmed,
    ).length
      * 100)
      / props.batch.targets.length,
  ),
)
</script>

<template>
  <section
    :class="{ 'mx-3 mt-3 rounded-lg border bg-muted/30 p-3': compact }"
    class="grid shrink-0 gap-2 text-sm tabular-nums"
  >
    <div
      v-if="compact"
      class="flex items-center justify-between gap-2 font-medium"
    >
      <span>{{ i18n.t('unfollow.action') }}</span>
      <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground"
        >@{{ batch.viewer.handle }}</span
      >
      <span>{{ percent }}%</span>
    </div>
    <Progress
      :model-value="percent"
      :aria-label="i18n.t('unfollow.action')"
    />
    <p
      role="status"
      class="text-xs/5 text-muted-foreground"
    >
      {{ summary }}
    </p>
    <p
      v-if="batch.isCancelling"
      role="status"
    >
      {{ i18n.t('unfollow.cancelling') }}
    </p>
    <p
      v-else-if="batch.isLimited"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('unfollow.limited') }} · {{ i18n.t('unfollow.paused') }}
    </p>
    <p
      v-else-if="batch.pauseReason"
      role="status"
      class="text-pretty"
    >
      {{
        i18n.t(
          batch.pauseReason === UNFOLLOW_SIGNALS.network
            ? 'unfollow.networkPaused'
            : 'unfollow.timeoutPaused',
        )
      }}
      {{ i18n.t('unfollow.resumeHint') }}
    </p>
    <p
      v-else-if="batch.isRestored"
      role="status"
    >
      {{ i18n.t('unfollow.restored') }}
    </p>
    <p v-else-if="batch.isPaused">{{ i18n.t('unfollow.paused') }}</p>
    <p v-else-if="batch.countdown">
      {{ i18n.t('unfollow.next', [String(batch.countdown)]) }}
    </p>
    <p
      v-else-if="target"
      class="truncate"
    >
      {{ i18n.t('unfollow.processing') }} · @{{ target.handle }}
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <Button
        @click="emit('view')"
        v-if="compact"
        size="sm"
        variant="ghost"
        class="mr-auto"
        >{{ i18n.t('followingSync.details') }}</Button
      >
      <Button
        @click="
          emit(
            'control',
            batch.isPaused ? BATCH_ACTIONS.resume : BATCH_ACTIONS.pause,
          )
        "
        :disabled="batch.isCancelling"
        size="sm"
        variant="outline"
        >{{ i18n.t(batch.isPaused ? 'common.resume' : 'common.pause') }}</Button
      >
      <Button
        @click="emit('control', BATCH_ACTIONS.cancel)"
        :disabled="batch.isCancelling"
        size="sm"
        variant="destructive"
        >{{ i18n.t('unfollow.cancel') }}</Button
      >
    </div>
  </section>
</template>
