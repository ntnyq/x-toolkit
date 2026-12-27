<script lang="ts" setup>
import { Eye, EyeOff, Trash2 } from '@lucide/vue'
import { computed, onScopeDispose, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { activeLocale } from '~/utils/language'
import {
  AD_MATCHES,
  AD_OBSERVE_KEY,
  AD_REVIEW_KEY,
  AD_REVIEW_MS,
  AD_STATS_KEY,
  OPERATIONS,
  readAdCounts,
} from './model'
import ReviewCountdown from './ReviewCountdown.vue'
import { API_SOURCES } from './signals'
import { STRUCTURE_KEYS } from './structure'
import type { AdCounts, StructureTotals } from './model'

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
   * Count selected placements while leaving them visible across tabs.
   */
  observing: boolean
  /**
   * Shared review deadline in epoch milliseconds, or zero when inactive.
   */
  reviewUntil: number
}

const props = defineProps<Props>()

/**
 * The combined view includes older counts without an operation breakdown.
 */
const selected = shallowRef<'all' | (typeof OPERATIONS)[number]>('all')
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
 * Session and lifetime values use the same evidence definitions.
 */
const diagnostics = computed(() => ({
  session: summarize(session.value),
  total: summarize(total.value),
}))

/**
 * Keep unscoped historical data out of individual operation totals.
 */
const breakdown = computed(() => ({
  session: selectTotals(session.value),
  total: selectTotals(total.value),
}))

/**
 * Show only the active operation's response counter when filtered.
 */
const visibleKeys = computed(() =>
  STRUCTURE_KEYS.filter(
    key =>
      selected.value === 'all'
      || !key.endsWith('Responses')
      || selected.value === key,
  ),
)

/**
 * Combine matching paths and JSON types from both storage areas.
 */
const fieldRows = computed(() => {
  const result = new Map<
    string,
    { label: string; session: number; total: number }
  >()

  for (const column of ['session', 'total'] as const) {
    for (const { path, kind, count } of breakdown.value[column].fields ?? []) {
      const label =
        path === '*' ? i18n.t('adStats.unclassified') : `${path} (${kind})`
      const row = result.get(label) ?? { label, session: 0, total: 0 }

      row[column] = count
      result.set(label, row)
    }
  }

  return [...result.values()].sort((a, b) => b.total - a.total)
})

/**
 * Keep rows stable across session resets and independent storage updates.
 */
const typeRows = computed(() =>
  [
    ...new Set(
      [
        ...(breakdown.value.session.types ?? []),
        ...(breakdown.value.total.types ?? []),
      ].map(item => item.name),
    ),
  ]
    .sort()
    .map(name => ({
      name,
      session:
        breakdown.value.session.types?.find(item => item.name === name)?.count
        ?? 0,
      total:
        breakdown.value.total.types?.find(item => item.name === name)?.count
        ?? 0,
    })),
)

/**
 * Keep the exit switch available after a user pauses cleanup.
 */
const observationDisabled = computed(
  () =>
    busy.value || !!props.reviewUntil || (!props.enabled && !props.observing),
)

/**
 * Use identical ordering for summary cards and detailed counters.
 */
const columns = ['session', 'total'] as const

/**
 * List the raw API fields after the derived counters.
 */
const metrics = [
  'responses',
  'unparsed',
  'apiHits',
  'matched',
  'unmatched',
  'domHits',
  'observed',
  ...API_SOURCES,
] as const

/**
 * Display GraphQL names exactly as recorded by X.
 */
const operationNames = {
  /**
   * Ranked Home timeline.
   */
  homeResponses: 'HomeTimeline',
  /**
   * Chronological Following timeline.
   */
  followingResponses: 'HomeLatestTimeline',
  /**
   * Search results.
   */
  searchResponses: 'SearchTimeline',
  /**
   * Post detail and replies.
   */
  replyResponses: 'TweetDetail',
} as const

/**
 * Ignore stale reads when other tabs record or clear ads during initialization.
 */
let revision = 0

/**
 * @param counts - Session or lifetime storage.
 * @returns The combined view or just the selected operation.
 */
function selectTotals(counts: AdCounts): StructureTotals {
  return selected.value === 'all'
    ? counts
    : (counts.operations?.[selected.value] ?? {})
}

/**
 * Keep overlapping API and DOM evidence separate from the hidden total.
 * @param counts - Counters for one storage area.
 * @returns Summary metrics and individual API field counts.
 */
function summarize(counts: AdCounts) {
  const apiHits = API_SOURCES.reduce((sum, key) => sum + (counts[key] ?? 0), 0)
  const domHits = AD_MATCHES.reduce(
    (sum, key) => (key.endsWith(':api') ? sum : sum + (counts[key] ?? 0)),
    counts.observedDom ?? 0,
  )

  return {
    ...counts,
    apiHits,
    domHits,
    unmatched: Math.max(0, apiHits - (counts.matched ?? 0)),
  }
}

/**
 * @param metric - Aggregate key or raw X field.
 * @returns A localized metric name or the literal source identifier.
 */
function metricLabel(metric: (typeof metrics)[number]) {
  switch (metric) {
    case 'entryId':
      return 'promoted-tweet'
    case 'promotedMetadata':
    case 'promoted_metadata':
    case 'promotion':
      return metric
    default:
      return i18n.t(`adStats.${metric}`)
  }
}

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
 * @param action - Clear counts, switch observation mode or toggle temporary review.
 */
async function update(action: 'clear' | 'review' | 'observe') {
  busy.value = true
  failed.value = false

  try {
    if (action === 'clear') {
      failed.value =
        (await browser.runtime.sendMessage({ type: 'clear-ad-stats' })) !== true
      await refresh()
    } else if (action === 'observe') {
      await browser.storage.local.set({ [AD_OBSERVE_KEY]: !props.observing })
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
        :disabled="
          busy || !(Object.keys(session).length || Object.keys(total).length)
        "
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
          rows
            .reduce((sum, row) => sum + row[column], 0)
            .toLocaleString(activeLocale)
        }}</strong>
      </div>
    </div>
    <div class="flex items-center gap-3 border-t pt-3">
      <div class="flex-1">
        <p class="font-medium">{{ i18n.t('adStats.observe') }}</p>
        <p class="text-xs text-muted-foreground">
          {{ i18n.t('adStats.observeHint') }}
        </p>
      </div>
      <Switch
        @update:model-value="update('observe')"
        :aria-label="i18n.t('adStats.observe')"
        :model-value="observing"
        :disabled="observationDisabled"
      />
    </div>
    <div
      v-if="reviewUntil"
      class="flex flex-wrap items-center gap-3 border-t pt-3"
    >
      <ReviewCountdown :until="reviewUntil" />
      <Button
        @click="update('review')"
        :disabled="busy"
        class="h-auto max-w-full whitespace-normal"
      >
        <EyeOff aria-hidden="true" />{{ i18n.t('adStats.stop') }}
      </Button>
      <p
        role="status"
        class="basis-full text-xs text-muted-foreground"
      >
        {{
          i18n.t('adStats.until', [
            new Date(reviewUntil).toLocaleTimeString(activeLocale),
          ])
        }}
      </p>
    </div>
    <details class="border-t pt-3 space-y-3">
      <summary class="cursor-pointer font-medium">
        {{ i18n.t('adStats.review') }}
      </summary>
      <div
        v-if="!observing && !reviewUntil"
        class="flex flex-wrap items-center gap-3 border-t pt-3"
      >
        <Button
          @click="update('review')"
          :disabled="busy || !enabled"
          variant="outline"
          class="h-auto max-w-full whitespace-normal"
        >
          <Eye aria-hidden="true" />{{ i18n.t('adStats.start') }}
        </Button>
        <p class="min-w-40 flex-1 text-xs text-muted-foreground">
          {{ i18n.t('adStats.hint') }}
        </p>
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
      <details>
        <summary class="cursor-pointer font-medium">
          {{ i18n.t('adStats.diagnostics') }}
        </summary>
        <table class="mt-2 w-full text-left text-xs tabular-nums">
          <thead>
            <tr>
              <th>{{ i18n.t('adStats.diagnostics') }}</th>
              <th
                v-for="column in columns"
                :key="column"
                class="text-right"
              >
                {{ i18n.t(`adStats.${column}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="metric in metrics"
              :key="metric"
            >
              <td class="py-1 wrap-anywhere">
                {{ metricLabel(metric) }}
              </td>
              <td
                v-for="column in columns"
                :key="column"
                class="text-right"
              >
                {{
                  (diagnostics[column][metric] ?? 0).toLocaleString(
                    activeLocale,
                  )
                }}
              </td>
            </tr>
          </tbody>
        </table>
        <p class="mt-2 text-xs text-muted-foreground">
          {{ i18n.t('adStats.explanation') }}
        </p>
      </details>
      <details>
        <summary class="cursor-pointer font-medium">
          {{ i18n.t('adStats.structure') }}
        </summary>
        <Select v-model="selected">
          <SelectTrigger
            :aria-label="i18n.t('adStats.operation')"
            class="mt-2 w-full"
            ><SelectValue
          /></SelectTrigger>
          <SelectContent
            ><SelectItem value="all">{{
              i18n.t('adStats.allOperations')
            }}</SelectItem>
            <SelectItem
              v-for="key in OPERATIONS"
              :key
              :value="key"
              >{{ operationNames[key] }}</SelectItem
            ></SelectContent
          >
        </Select>
        <table class="mt-2 w-full text-left text-xs tabular-nums">
          <thead>
            <tr>
              <th>{{ i18n.t('adStats.structure') }}</th>
              <th
                v-for="column in columns"
                :key="column"
                class="text-right"
              >
                {{ i18n.t(`adStats.${column}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="metric in visibleKeys"
              :key="metric"
            >
              <td class="py-1 wrap-anywhere">
                {{ i18n.t(`adStats.${metric}`) }}
              </td>
              <td
                v-for="column in columns"
                :key="column"
                class="text-right"
              >
                {{
                  (breakdown[column][metric] ?? 0).toLocaleString(activeLocale)
                }}
              </td>
            </tr>
            <tr v-if="fieldRows.length">
              <th
                colspan="3"
                class="pt-3"
              >
                {{ i18n.t('adStats.fieldPaths') }}
              </th>
            </tr>
            <tr
              v-for="row in fieldRows"
              :key="row.label"
            >
              <td class="py-1 font-mono wrap-anywhere">{{ row.label }}</td>
              <td
                v-for="column in columns"
                :key="column"
                class="text-right"
              >
                {{ row[column].toLocaleString(activeLocale) }}
              </td>
            </tr>
            <tr v-if="typeRows.length">
              <th
                colspan="3"
                class="pt-3"
              >
                {{ i18n.t('adStats.typeNames') }}
              </th>
            </tr>
            <tr
              v-for="item in typeRows"
              :key="item.name"
            >
              <td class="py-1 wrap-anywhere">
                {{
                  item.name === 'Other'
                    ? i18n.t('adStats.unclassified')
                    : item.name
                }}
              </td>
              <td
                v-for="column in columns"
                :key="column"
                class="text-right"
              >
                {{ item[column].toLocaleString(activeLocale) }}
              </td>
            </tr>
          </tbody>
        </table>
        <p class="mt-2 wrap-anywhere text-xs text-muted-foreground">
          {{ i18n.t('adStats.paramHint') }}
        </p>
        <p class="mt-2 text-xs text-muted-foreground">
          {{ i18n.t('adStats.structureHint') }}
        </p>
      </details>
    </details>
    <p
      v-if="failed"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
  </Card>
</template>
