<script lang="ts" setup>
import { useIntervalFn, useTimestamp } from '@vueuse/core'
import { computed } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Progress } from '~/components/ui/progress'
import { activeLocale } from '~/utils/language'
import { SYNC_STATES } from '../constants/job'
import type { FollowingJob } from '../schemas/job'

/**
 * Progress presentation for the two extension surfaces.
 */
interface Props {
  /**
   * Session shared across extension views.
   */
  job: FollowingJob
  /**
   * Use the toolbar layout and open settings for details.
   * @default false
   */
  compact?: boolean
}

/**
 * Live counts supplied by the sync manager.
 */
const props = defineProps<Props>()

/**
 * Control the current scan or switch views on explicit user actions.
 */
const emit = defineEmits<{
  pause: []
  resume: []
  view: []
  stop: []
}>()

/**
 * Recompute rates once per second, including while pagination stalls.
 */
const now = useTimestamp({ scheduler: tick => useIntervalFn(tick, 1000) })

/**
 * Restored scans exclude the time spent waiting for manual continuation.
 */
const isPaused = computed(() => props.job.state === SYNC_STATES.paused)

/**
 * Explain why a paused scan needs manual continuation.
 */
const pauseHint = computed(() => {
  if (props.job.pauseReason === 'network') {
    return i18n.t('followingSync.networkPaused')
  }

  return props.job.pauseReason === 'timeout'
    ? i18n.t('followingSync.timeoutPaused')
    : i18n.t('followingSync.restored')
})

/**
 * Use wall time so delayed ticks in a background tab do not inflate throughput.
 */
const elapsed = computed(() =>
  Math.max(
    0,
    Math.floor(
      (isPaused.value
        ? (props.job.elapsedMs ?? 0)
        : now.value - props.job.startedAt) / 1000,
    ),
  ),
)
/**
 * Avoid extrapolating before the first full second of data.
 */
const speed = computed(() =>
  elapsed.value ? props.job.count / elapsed.value : 0,
)
/**
 * Unavailable until both the profile and the first accounts arrive.
 */
const remaining = computed(() =>
  speed.value
    ? Math.ceil((props.job.total - props.job.count) / speed.value)
    : undefined,
)
/**
 * Keep the track indeterminate during account discovery.
 */
const percent = computed(() =>
  props.job.total
    ? Math.floor((props.job.count / props.job.total) * 100)
    : null,
)
/**
 * A stalled page may need foreground rendering to resume infinite scrolling.
 */
const isStalled = computed(
  () =>
    !isPaused.value
    && props.job.stage?.warnAt !== undefined
    && now.value >= props.job.stage?.warnAt,
)
/**
 * Show the selected mode once the profile count is available.
 */
const statusText = computed(() => {
  if (isPaused.value) {
    return props.job.total
      ? i18n.t('followingSync.paused', [
          String(props.job.count),
          String(props.job.total),
        ])
      : i18n.t('followingSync.interrupted')
  }

  if (!props.job.total) {
    return i18n.t('followingSync.loading')
  }

  return i18n.t(
    props.job.preferences.background
      ? 'followingSync.runningBackground'
      : 'followingSync.running',
    [String(props.job.count), String(props.job.total)],
  )
})
</script>

<template>
  <section
    :class="compact ? 'mx-3 mt-3 gap-2 bg-muted/30 p-3 text-sm' : 'gap-3 p-4'"
    class="grid shrink-0 rounded-lg border tabular-nums"
  >
    <div
      v-if="job.viewer"
      class="truncate text-xs text-muted-foreground"
    >
      @{{ job.viewer.handle }}
    </div>
    <div
      class="flex items-center justify-between gap-2 font-medium"
      role="status"
    >
      <span>{{ statusText }}</span>
      <span v-if="percent !== null">{{ percent }}%</span>
    </div>
    <Progress
      :model-value="percent"
      :aria-label="i18n.t('relationships.sync')"
    />
    <div
      class="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"
    >
      <span>{{ i18n.t('followingSync.elapsed', [String(elapsed)]) }}</span>
      <span v-if="speed && !compact">{{
        i18n.t('followingSync.speed', [
          speed.toLocaleString(activeLocale, { maximumFractionDigits: 1 }),
        ])
      }}</span>
      <span v-if="!isPaused && !isStalled && remaining !== undefined">{{
        i18n.t('followingSync.remaining', [String(remaining)])
      }}</span>
    </div>
    <p
      v-if="isPaused"
      class="text-xs text-muted-foreground"
    >
      {{ pauseHint }}
    </p>
    <p
      v-if="isStalled && !compact"
      role="status"
      class="text-sm font-medium"
    >
      {{ i18n.t('followingSync.stalled') }}
    </p>
    <div
      class="flex flex-wrap items-center justify-between gap-3 border-t pt-3"
    >
      <span
        v-if="!compact && !isPaused"
        class="text-xs text-muted-foreground"
        >{{
          i18n.t(
            job.preferences.background
              ? 'followingSync.keepOpen'
              : 'followingSync.foreground',
          )
        }}</span
      >
      <div
        :class="{ 'w-full justify-between': compact }"
        class="flex flex-wrap gap-2"
      >
        <Button
          @click="emit('view')"
          v-if="!isPaused || compact"
          :disabled="!compact && !job.stage"
          :variant="isStalled ? 'default' : 'outline'"
          size="sm"
          >{{
            i18n.t(compact ? 'followingSync.details' : 'followingSync.view')
          }}</Button
        >
        <Button
          @click="emit('resume')"
          v-if="isPaused"
          size="sm"
          >{{ i18n.t('followingSync.resume') }}</Button
        >
        <Button
          @click="emit('pause')"
          v-else
          variant="outline"
          size="sm"
          >{{ i18n.t('followingSync.pause') }}</Button
        >
        <Button
          @click="emit('stop')"
          variant="outline"
          size="sm"
          >{{ i18n.t('relationships.stop') }}</Button
        >
      </div>
    </div>
  </section>
</template>
