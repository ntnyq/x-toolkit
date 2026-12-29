<script lang="ts" setup>
import { formatDurationClock } from '@ntnyq/utils'
import { useIntervalFn, useTimestamp } from '@vueuse/core'

/**
 * The parent mounts the timer only during an active review.
 */
const props = defineProps<{
  /**
   * Shared review deadline in epoch milliseconds.
   */
  until: number
}>()

/**
 * Recalculate from wall time each second so background tab throttling cannot extend the review.
 */
const now = useTimestamp({ scheduler: tick => useIntervalFn(tick, 1000) })

/**
 * Round up to keep the last partial second visible.
 */
const remaining = computed(() =>
  Math.max(0, Math.ceil((props.until - now.value) / 1000)),
)
</script>

<template>
  <span
    role="timer"
    class="font-medium tabular-nums"
    >{{ formatDurationClock(remaining, { mode: 'totalMinutes' }) }}</span
  >
</template>
