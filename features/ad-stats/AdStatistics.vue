<script lang="ts" setup>
import { Eye, EyeOff, Trash2 } from '@lucide/vue'
import { computed, onScopeDispose, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import {
  AD_MATCHES,
  AD_REVIEW_KEY,
  AD_REVIEW_MS,
  AD_STATS_KEY,
  readAdCounts,
} from './model'
import type { AdCounts } from './model'

/**
 * Localized label keys derive from the reporting protocol.
 */
type Placement = (typeof AD_MATCHES)[number] extends `${infer Name}:${string}`
  ? Name
  : never
/**
 * Detection signals shared by multiple placements.
 */
type Reason = (typeof AD_MATCHES)[number] extends `${string}:${infer Name}`
  ? Name
  : never

interface Props {
  /**
   * Whether at least one ad filter is currently active.
   */
  enabled: boolean
  /**
   * Shared review deadline in epoch milliseconds, or zero when inactive.
   */
  reviewUntil: number
}

const props = defineProps<Props>()

const session = shallowRef<AdCounts>({})
const total = shallowRef<AdCounts>({})
const failed = shallowRef(false)
const busy = shallowRef(false)

/**
 * Combine evidence and placement without storing a history of individual ads.
 */
const rows = computed(() =>
  AD_MATCHES.map(key => {
    const [placement, reason] = key.split(':') as [Placement, Reason]

    return {
      key,
      placement,
      reason,
      session: session.value[key] ?? 0,
      total: total.value[key] ?? 0,
    }
  }).filter(item => item.session || item.total),
)

/**
 * Use identical ordering for summary cards and detailed counters.
 */
const columns = ['session', 'total'] as const

/**
 * Ignore stale reads when other tabs record or clear ads during initialization.
 */
let revision = 0

/**
 * Refresh both columns when a background write finishes.
 */
async function refresh() {
  const current = ++revision

  try {
    const [recent, all] = await Promise.all([
      browser.storage.session.get(AD_STATS_KEY),
      browser.storage.local.get(AD_STATS_KEY),
    ])

    if (current === revision) {
      session.value = readAdCounts(recent[AD_STATS_KEY])
      total.value = readAdCounts(all[AD_STATS_KEY])
    }
  } catch {
    failed.value = true
  }
}

/**
 * @param changes - Ignore unrelated preference and download notifications.
 */
function changed(changes: Record<string, unknown>) {
  if (AD_STATS_KEY in changes) {
    refresh()
  }
}

browser.storage.onChanged.addListener(changed)
onScopeDispose(() => browser.storage.onChanged.removeListener(changed))
refresh()

/**
 * @param action - Clear both counter sets or toggle the shared review deadline.
 */
async function update(action: 'clear' | 'review') {
  busy.value = true
  failed.value = false

  try {
    if (action === 'clear') {
      failed.value =
        (await browser.runtime.sendMessage({ type: 'clear-ad-stats' })) !== true
      await refresh()
    } else if (props.reviewUntil) {
      await browser.storage.local.remove(AD_REVIEW_KEY)
    } else {
      await browser.storage.local.set({
        [AD_REVIEW_KEY]: Date.now() + AD_REVIEW_MS,
      })
    }
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Card class="gap-3 p-4 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-semibold">{{ i18n.t('adStats.title') }}</h3>
      <Button
        @click="update('clear')"
        :disabled="busy || !rows.length"
        variant="ghost"
        size="sm"
        ><Trash2 aria-hidden="true" />{{ i18n.t('adStats.clear') }}</Button
      >
    </div>
    <div class="grid grid-cols-2 gap-3">
      <div
        v-for="column in columns"
        :key="column"
        class="rounded-lg bg-muted/60 px-3 py-2"
      >
        <span class="text-xs text-muted-foreground">{{
          i18n.t(`adStats.${column}`)
        }}</span>
        <strong class="block text-xl tabular-nums">{{
          rows.reduce((sum, row) => sum + row[column], 0).toLocaleString()
        }}</strong>
      </div>
    </div>
    <details v-if="rows.length">
      <summary class="cursor-pointer font-medium">
        {{ i18n.t('adStats.details') }}
      </summary>
      <table class="mt-2 w-full text-left text-xs tabular-nums">
        <thead>
          <tr class="text-muted-foreground">
            <th>{{ i18n.t('adStats.details') }}</th>
            <th class="text-right">{{ i18n.t('adStats.session') }}</th>
            <th class="text-right">{{ i18n.t('adStats.total') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.key"
            class="border-t"
          >
            <td class="py-2">
              {{ i18n.t(`adStats.${row.placement}`)
              }}<span class="block text-muted-foreground">{{
                i18n.t(`adStats.${row.reason}`)
              }}</span>
            </td>
            <td class="text-right">{{ row.session }}</td>
            <td class="text-right">{{ row.total }}</td>
          </tr>
        </tbody>
      </table>
    </details>
    <p
      v-else
      class="text-xs text-muted-foreground"
    >
      {{ i18n.t('adStats.empty') }}
    </p>
    <div class="flex flex-wrap items-center gap-3 border-t pt-3">
      <Button
        @click="update('review')"
        :disabled="busy || (!enabled && !reviewUntil)"
        :variant="reviewUntil ? 'default' : 'outline'"
      >
        <component
          :is="reviewUntil ? EyeOff : Eye"
          aria-hidden="true"
        />{{ i18n.t(reviewUntil ? 'adStats.stop' : 'adStats.start') }}
      </Button>
      <p
        class="min-w-40 flex-1 text-xs text-muted-foreground"
        role="status"
      >
        {{
          reviewUntil
            ? i18n.t('adStats.until', [
                new Date(reviewUntil).toLocaleTimeString(),
              ])
            : i18n.t('adStats.hint')
        }}
      </p>
    </div>
    <p
      v-if="failed"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
  </Card>
</template>
