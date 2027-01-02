import { computed, onScopeDispose, shallowRef } from 'vue'
import { formatDay } from '~/features/browsing-history/utils/filters'
import { CIRCLE_RETENTION_DAYS } from '~/schemas/interaction-circle/model'
import { getCircleRange } from '../utils/aggregate'

/**
 * Keep presets and manual bounds aligned with the local calendar.
 * @returns Selected dates and an explicit refresh for suspended pages.
 */
export function useCircleDates() {
  const today = shallowRef(formatDay())
  const midnight = computed(() => new Date(`${today.value}T00:00:00`))
  const earliestDay = computed(() =>
    formatDay(midnight.value.getTime(), 1 - CIRCLE_RETENTION_DAYS),
  )

  // Use local calendar days so daylight saving transitions preserve midnight.
  let midnightTimer: ReturnType<typeof setTimeout>

  function updateDay() {
    clearTimeout(midnightTimer)
    const next = new Date()

    next.setHours(24, 0, 0, 0)
    midnightTimer = setTimeout(
      updateDay,
      Math.max(1, next.getTime() - Date.now()),
    )
    today.value = formatDay()
  }

  function onVisibilityChange() {
    if (!document.hidden) {
      updateDay()
    }
  }

  updateDay()

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  onScopeDispose(() => {
    clearTimeout(midnightTimer)

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  })
  const period = shallowRef<1 | 7 | 30 | 0>(7)
  const start = shallowRef(formatDay(Date.now(), -6))
  const end = shallowRef(formatDay())
  const range = computed(() => {
    try {
      if (period.value) {
        return getCircleRange(period.value, midnight.value)
      }

      if (start.value >= earliestDay.value && end.value <= today.value) {
        return getCircleRange({ start: start.value, end: end.value })
      }
    } catch {
      // Native date fields can be incomplete during keyboard editing.
    }
  })
  const dates = computed(() =>
    range.value
      ? [formatDay(range.value.startMs), formatDay(range.value.endMs - 1)].join(
          ' – ',
        )
      : '',
  )

  return {
    today,
    earliestDay,
    start,
    end,
    period,
    range,
    dates,
    updateDay,
  }
}
