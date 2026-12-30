<script lang="ts" setup>
import { i18n } from '#i18n'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { REPLY_SORT_ORDER } from '../constants/automatic'
import { getReplyComparison } from '../utils/checks'
import ViewerRanks from './ViewerRanks.vue'
import type { ViewerComparison } from '../types'
import type { Check } from '../utils/checks'

/**
 * Thread observations and optional cross-viewer evidence.
 */
interface Props {
  /**
   * Both sort observations for one viewer and parent post.
   */
  check: Extract<Check, { kind: 'thread' }>
  /**
   * Independent ID comparisons for two identified viewers of this parent.
   */
  viewers?: ViewerComparison
}

/**
 * Use the same captured thread for coverage and ranking comparisons.
 */
const props = defineProps<Props>()

/**
 * Keep unknown counts distinct from a confirmed zero when a sort is missing.
 */
const comparison = computed(() => getReplyComparison(props.check))

/**
 * Only the original observations determine the diagnostic heading.
 */
const coverage = computed(() => comparison.value?.coverage)

/**
 * Distinguish two empty filtered lists from matching observed replies.
 */
const filteredSummary = computed(() => {
  const filtered = comparison.value?.filtered

  if (!filtered) {
    return
  }

  if (filtered.relevance || filtered.recency) {
    return i18n.t('diagnostics.filteredDifferent', [
      filtered.shared,
      filtered.relevance,
      filtered.recency,
    ])
  }

  return filtered.shared
    ? i18n.t('diagnostics.filteredSame', [filtered.shared])
    : i18n.t('diagnostics.filteredEmpty')
})

/**
 * Distinguish a visible list boundary from complete rank coverage.
 */
const summary = computed(() => {
  if (coverage.value?.scrolledDifferent) {
    return i18n.t('diagnostics.scrolledDifferent')
  }

  return i18n.t(
    coverage.value?.covered ? 'diagnostics.covered' : 'diagnostics.partial',
  )
})

/**
 * Render page evidence independently of the sampled reply's visibility.
 */
const rows = computed(() =>
  REPLY_SORT_ORDER.map(sort => {
    const result = props.check[sort]
    const info = result?.diagnostics
    const labels: string[] = []

    if (result && info) {
      labels.push(
        i18n.t('diagnostics.count', [result.ids.length, info.expected ?? '—']),
        i18n.t(`diagnostics.${info.pagination}`),
        i18n.t(info.nested ? 'diagnostics.nested' : 'diagnostics.noNested'),
      )

      if (info.scrolled) {
        labels.push(i18n.t('diagnostics.scrolled'))
      }

      if (info.expected !== undefined && info.expected !== result.ids.length) {
        labels.push(i18n.t('diagnostics.mismatch'))
      }

      for (const issue of info.issues) {
        labels.push(i18n.t(`diagnostics.${issue}`))
      }
    } else {
      labels.push(i18n.t('diagnostics.unavailable'))
    }

    if (coverage.value) {
      labels.push(i18n.t('diagnostics.exclusive', [coverage.value[sort]]))
    }

    const previews = new Map(result?.previews?.map(item => [item.id, item]))

    return {
      sort,
      labels,
      counts: comparison.value?.counts[sort],
      replies: (coverage.value?.exclusive[sort] ?? []).map(reply => ({
        ...reply,
        preview: previews.get(reply.id),
      })),
    }
  }),
)

/**
 * Keep the cross-sort union separate from each observed ranking.
 */
const VIEWER_MODES = [...REPLY_SORT_ORDER, 'union'] as const

/**
 * Each direction links to replies seen by just one viewer.
 */
const VIEWER_SIDES = ['onlyCurrent', 'onlyPrevious'] as const
</script>

<template>
  <CollapsibleSection
    class="w-full min-w-0 space-y-2 text-sm text-muted-foreground"
    trigger-class="font-medium text-foreground"
    content-class="space-y-2"
  >
    <template #title>
      {{ i18n.t('diagnostics.title') }} ·
      {{ summary }}
    </template>
    <div
      v-if="viewers"
      class="rounded-md border p-2 space-y-2"
    >
      <p class="font-medium text-foreground">
        {{ i18n.t('diagnostics.viewers', [viewers.current, viewers.previous]) }}
      </p>
      <div
        v-for="mode in VIEWER_MODES"
        :key="mode"
      >
        <p>
          {{ i18n.t(`diagnostics.${mode}`) }} ·
          {{
            i18n.t('diagnostics.overlap', [
              viewers[mode].shared,
              viewers[mode].loaded,
            ])
          }}
          <template v-if="mode === 'union' && viewers.difference">
            ·
            {{
              i18n.t(
                viewers.difference < 0
                  ? 'diagnostics.above'
                  : 'diagnostics.below',
                [Math.abs(viewers.difference)],
              )
            }}
          </template>
        </p>
        <ViewerRanks
          v-if="mode !== 'union'"
          :viewers
          :mode
        />
        <div
          v-for="side in VIEWER_SIDES"
          :key="side"
        >
          <CollapsibleSection v-if="viewers[mode][side].length">
            <template #title>
              {{
                i18n.t('diagnostics.viewerOnly', [
                  side === 'onlyCurrent' ? viewers.current : viewers.previous,
                  viewers[mode][side].length,
                ])
              }}
            </template>
            <div class="max-h-40 overflow-y-auto">
              <a
                v-for="id in viewers[mode][side]"
                :key="id"
                :href="`https://x.com/i/status/${id}`"
                target="_blank"
                rel="noopener noreferrer"
                class="block break-all underline"
                >{{ id }}</a
              >
            </div>
          </CollapsibleSection>
        </div>
      </div>
    </div>
    <div
      v-if="filteredSummary"
      class="space-y-1 rounded-md bg-muted p-2"
    >
      <p
        v-if="comparison"
        class="font-medium text-foreground"
      >
        {{ i18n.t('diagnostics.combined', [comparison.loaded]) }}
        <template v-if="comparison.difference">
          ·
          {{
            i18n.t(
              comparison.difference < 0
                ? 'diagnostics.above'
                : 'diagnostics.below',
              [Math.abs(comparison.difference)],
            )
          }}
        </template>
      </p>
      <p class="font-medium text-foreground">{{ filteredSummary }}</p>
      <p>{{ i18n.t('diagnostics.filteredHint') }}</p>
    </div>
    <div
      v-for="row in rows"
      :key="row.sort"
      class="space-y-1"
    >
      <p>
        <strong>{{ i18n.t(`diagnostics.${row.sort}`) }}</strong> ·
        {{ row.labels.join(' · ') }}
      </p>
      <p
        v-if="row.counts"
        class="flex flex-wrap gap-x-3 text-foreground tabular-nums"
      >
        <span
          v-for="(count, source) in row.counts"
          :key="source"
          >{{ i18n.t(`diagnostics.${source}`) }} {{ count }}</span
        >
      </p>
      <ul
        v-if="row.replies.length"
        class="max-h-48 overflow-y-auto rounded-md border divide-y"
      >
        <li
          v-for="reply in row.replies"
          :key="reply.id"
        >
          <a
            :href="`https://x.com/i/status/${reply.id}`"
            target="_blank"
            rel="noopener noreferrer"
            class="flex flex-wrap items-center gap-x-2 px-2 py-1.5 tabular-nums hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span>#{{ reply.rank }}</span>
            <bdi class="break-all font-medium text-foreground">{{
              reply.preview?.author
                ? `@${reply.preview.author}`
                : i18n.t('diagnostics.unknownAuthor')
            }}</bdi>
            <span
              :class="{
                'font-medium text-amber-700 dark:text-amber-400':
                  reply.preview?.source === 'spamSection',
              }"
              class="rounded-sm bg-muted px-1.5 text-xs"
              >{{
                i18n.t(
                  `diagnostics.${reply.preview?.source ?? 'unknownSource'}`,
                )
              }}</span
            >
            <bdi class="w-full wrap-break-word text-foreground">{{
              reply.preview?.excerpt ?? i18n.t('diagnostics.noExcerpt')
            }}</bdi>
            <span class="break-all text-foreground">{{ reply.id }}</span>
            <span class="ml-auto underline underline-offset-2"
              >{{ i18n.t('diagnostics.openReply') }}
              <span aria-hidden="true">↗</span></span
            >
          </a>
        </li>
      </ul>
    </div>
    <p v-if="coverage?.relevance || coverage?.recency">
      {{ i18n.t('diagnostics.different') }}
    </p>
  </CollapsibleSection>
</template>
