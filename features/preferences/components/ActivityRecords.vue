<script lang="ts" setup>
import { i18n } from '#i18n'
import {
  ClearActivity,
  clearReadRecords,
  readActivityAccounts,
  updateActivity,
} from '~/features/browsing'
import { useHistoryAccounts } from '~/features/browsing-history'
import { MAINTENANCE_ACTIONS } from '~/schemas/browsing-history/activity'

/**
 * Settings surface scopes each destructive action to one store and viewer.
 */
const props = defineProps<{
  /**
   * Manage playback positions instead of read posts.
   * @default false
   */
  progress?: boolean
  /**
   * Manage reader positions for each account.
   * @default false
   */
  positions?: boolean
  /**
   * Current read retention in days.
   * @default 30
   */
  days?: number
}>()

/**
 * Resolve a public handle when the viewer is connected.
 */
const { accounts } = useHistoryAccounts()

/**
 * Counts for nonempty accounts, including disconnected viewers.
 */
const records = shallowRef<{ id: string; count: number }[]>([])
/**
 * Storage errors leave the previous count visible.
 */
const hasError = shallowRef(false)

/**
 * Localized record count for the selected record category.
 */
const countLabel = computed(() =>
  props.positions
    ? 'reader.positions'
    : props.progress
      ? 'reading.videos'
      : 'reading.posts',
)
/**
 * Localized removal action for the selected record category.
 */
const clearLabel = computed(() =>
  props.positions
    ? 'reader.clear'
    : props.progress
      ? 'reading.clearProgress'
      : 'reading.clearRead',
)

/**
 * Refresh after retention changes or successful removal.
 */
async function refresh() {
  try {
    const ids = await readActivityAccounts(
      props.positions ? 'positions' : props.progress ? 'progress' : 'read',
    )
    const counts = await Promise.all(
      ids.map(async id => ({
        id,
        count: Number(
          await updateActivity(
            id,
            {
              action: props.positions
                ? MAINTENANCE_ACTIONS.countPositions
                : props.progress
                  ? MAINTENANCE_ACTIONS.countProgress
                  : MAINTENANCE_ACTIONS.countRead,
            },
            props.days,
          ),
        ),
      })),
    )

    records.value = counts.filter(item => item.count)
  } catch {
    hasError.value = true
  }
}

/**
 * Clear only the confirmed account and refresh the displayed totals.
 * @param id - Account selected by the user.
 */
async function remove(id: string) {
  try {
    if (props.positions) {
      await updateActivity(id, { action: MAINTENANCE_ACTIONS.clearPositions })
    } else if (props.progress) {
      await updateActivity(id, { action: MAINTENANCE_ACTIONS.clearProgress })
    } else {
      await clearReadRecords(id)
    }

    await refresh()
  } catch {
    hasError.value = true
  }
}

watch(
  () => props.days,
  () => {
    return refresh()
  },
  { immediate: true },
)
</script>

<template>
  <p
    v-if="hasError"
    role="alert"
    class="text-sm text-destructive"
  >
    {{ i18n.t('settings.saveFailed') }}
  </p>
  <div
    v-for="item in records"
    :key="item.id"
    class="flex flex-wrap items-center justify-between gap-2 text-sm"
  >
    <span
      >{{
        accounts.find(account => account.viewerId === item.id)?.handle
        ?? item.id
      }}
      ·
      {{ i18n.t(countLabel, [item.count]) }}</span
    >
    <ClearActivity
      @confirm="remove(item.id)"
      :label="i18n.t(clearLabel)"
    />
  </div>
</template>
