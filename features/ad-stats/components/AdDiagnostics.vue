<script lang="ts" setup>
import { computed, shallowRef } from 'vue'
import { i18n } from '#i18n'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { AD_MATCHES, API_SOURCES, OPERATIONS } from '../constants/counters'
import {
  DIAGNOSTIC_METRICS,
  STRUCTURE_GROUPS,
  STRUCTURE_KEYS,
} from '../constants/diagnostics'
import AdCountTable from './AdCountTable.vue'
import type { AdCounts, AdRow, StructureTotals } from '../types'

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

/**
 * Compare aggregate counters over the current session and all sessions.
 */
const props = defineProps<{
  /**
   * Session counters across all X tabs.
   */
  session: AdCounts
  /**
   * Lifetime counters across browser sessions.
   */
  total: AdCounts
}>()

/**
 * Selected subset of the API response data.
 */
const group = shallowRef<(typeof STRUCTURE_GROUPS)[number]>('metrics')
/**
 * The combined view includes older counts without an operation breakdown.
 */
const selected = shallowRef<'all' | (typeof OPERATIONS)[number]>('all')

/**
 * Combine evidence and placement without storing a history of individual ads.
 */
const rows = computed(() =>
  AD_MATCHES.map(key => {
    const [placement, reason] = key.split(':') as [Placement, Reason]

    return {
      key,
      label: i18n.t(`adStats.${placement}`),
      detail: i18n.t(`adStats.${reason}`),
      session: props.session[key] ?? 0,
      total: props.total[key] ?? 0,
    }
  }),
)

/**
 * Session and lifetime values use the same evidence definitions.
 */
const diagnostics = computed(() => ({
  session: summarize(props.session),
  total: summarize(props.total),
}))

/**
 * Keep unscoped historical data out of individual operation totals.
 */
const breakdown = computed(() => ({
  session: selectTotals(props.session),
  total: selectTotals(props.total),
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
 * Merge only the selected histogram and retain distinct JSON types per path.
 */
const structureRows = computed<AdRow[]>(() => {
  const counts = breakdown.value

  if (group.value === 'metrics') {
    return visibleKeys.value.map(key => ({
      key,
      label: i18n.t(`adStats.${key}`),
      session: counts.session[key] ?? 0,
      total: counts.total[key] ?? 0,
    }))
  }

  const result = new Map<string, AdRow>()

  for (const column of ['session', 'total'] as const) {
    if (group.value === 'fieldPaths') {
      for (const { path, kind, count } of counts[column].fields ?? []) {
        const key = path === '*' ? path : `${path}:${kind}`
        const row = result.get(key) ?? {
          key,
          label: path === '*' ? i18n.t('adStats.unclassified') : path,
          path: path === '*' ? undefined : path,
          detail: path === '*' ? undefined : kind,
          session: 0,
          total: 0,
        }

        row[column] += count
        result.set(key, row)
      }
    } else {
      for (const { name, count } of counts[column].types ?? []) {
        const row = result.get(name) ?? {
          key: name,
          label: name === 'Other' ? i18n.t('adStats.unclassified') : name,
          session: 0,
          total: 0,
        }

        row[column] += count
        result.set(name, row)
      }
    }
  }

  return [...result.values()]
})

/**
 * Keep raw API signals separate from the derived match counts.
 */
const diagnosticRows = computed(() =>
  DIAGNOSTIC_METRICS.map(key => ({
    key,
    label: metricLabel(key),
    session: diagnostics.value.session[key] ?? 0,
    total: diagnostics.value.total[key] ?? 0,
  })),
)

/**
 * Keep each table scoped to the active diagnostic category.
 */
const TABS = ['details', 'diagnostics', 'structure'] as const
/**
 * Display GraphQL names exactly as recorded by X.
 */
const OPERATION_NAMES = {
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
function metricLabel(metric: (typeof DIAGNOSTIC_METRICS)[number]) {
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
</script>

<template>
  <Tabs
    default-value="details"
    class="min-h-0 min-w-0 gap-3"
  >
    <TabsList class="grid h-auto grid-cols-3 gap-1 rounded-lg bg-muted p-1">
      <TabsTrigger
        v-for="tab in TABS"
        :key="tab"
        :value="tab"
        class="rounded-md border-0 px-1 py-1.5 whitespace-normal wrap-anywhere data-[state=active]:bg-highlight data-[state=active]:text-highlight-foreground data-[state=active]:shadow-sm"
        >{{ i18n.t(`adStats.${tab}`) }}</TabsTrigger
      >
    </TabsList>
    <TabsContent
      value="details"
      class="flex min-h-0 flex-col"
    >
      <AdCountTable
        :rows
        :empty-label="i18n.t('adStats.empty')"
        :heading="i18n.t('adStats.details')"
      />
    </TabsContent>
    <TabsContent
      value="diagnostics"
      class="flex min-h-0 flex-col"
    >
      <AdCountTable
        :rows="diagnosticRows"
        :heading="i18n.t('adStats.diagnostics')"
        :hint="i18n.t('adStats.explanation')"
      />
    </TabsContent>
    <TabsContent
      value="structure"
      class="flex min-h-0 flex-col"
    >
      <AdCountTable
        :scope="`${selected}:${group}`"
        :rows="structureRows"
        :heading="i18n.t(`adStats.${group}`)"
        :hint="i18n.t('adStats.structureHint')"
        :extra-hint="
          group === 'metrics' ? i18n.t('adStats.paramHint') : undefined
        "
      >
        <div class="grid min-w-0 grid-cols-2 gap-2 sm:w-3/5">
          <Select v-model="selected">
            <SelectTrigger
              :aria-label="i18n.t('adStats.operation')"
              class="text-xs"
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
                >{{ OPERATION_NAMES[key] }}</SelectItem
              ></SelectContent
            >
          </Select>

          <Select v-model="group">
            <SelectTrigger
              :aria-label="i18n.t('adStats.structure')"
              class="text-xs"
              ><SelectValue
            /></SelectTrigger>
            <SelectContent
              ><SelectItem
                v-for="key in STRUCTURE_GROUPS"
                :key
                :value="key"
                >{{ i18n.t(`adStats.${key}`) }}</SelectItem
              ></SelectContent
            >
          </Select>
        </div>
      </AdCountTable>
    </TabsContent>
  </Tabs>
</template>
