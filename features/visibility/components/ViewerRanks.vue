<script lang="ts" setup>
import { i18n } from '#i18n'
import LabeledField from '~/components/shared/LabeledField.vue'
import { Button } from '~/components/ui/button'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Input } from '~/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { FOLD_FILTERS, REPLY_PREVIEWS } from '../constants/report'
import { filterViewerReplies } from '../utils/rankFilters'
import type { ReplySort } from '../constants/automatic'
import type { ViewerComparison } from '../types'

/**
 * Both viewers have loaded the same conversation in both sorts.
 */
const props = defineProps<{
  /**
   * Identified viewers and the direct replies they loaded.
   */
  viewers: NonNullable<ViewerComparison>
  /**
   * A union has no display order and cannot supply ranks.
   */
  mode: ReplySort
}>()

/**
 * Live previews are optional for restored or private reports.
 */
const previews = inject(REPLY_PREVIEWS)

/**
 * Each sort owns independent search and gap bounds.
 */
const query = ref('')
/**
 * Empty lower bound includes ties.
 */
const minimum = ref<string | number>('')
/**
 * Empty upper bound includes the largest observed change.
 */
const maximum = ref<string | number>('')
/**
 * Unknown sections remain distinct from confirmed folds.
 */
const section = ref<(typeof FOLD_FILTERS)[number]>('allSections')

/**
 * Confirmed fold differences are sorted first and shown immediately.
 */
const comparison = computed(() => props.viewers[props.mode])

/**
 * Expand all matches while filtering.
 */
const hasActiveFilters = computed(
  () =>
    !!query.value.trim()
    || minimum.value !== ''
    || maximum.value !== ''
    || section.value !== 'allSections',
)
/**
 * Narrow the displayed rows without changing the overall summary.
 */
const matches = computed(() =>
  filterViewerReplies(
    comparison.value.replies,
    query.value,
    minimum.value,
    maximum.value,
    section.value,
    previews,
  ),
)

/**
 * Confirmed fold differences remain first after filtering.
 */
const groups = computed(() => {
  const replies = matches.value
  const foldChanges = replies.filter(reply => reply.foldChanged).length

  return [
    {
      folded: true,
      label: i18n.t('diagnostics.foldDifferences', [foldChanges]),
      replies: replies.slice(0, foldChanges),
    },
    {
      folded: false,
      label: i18n.t(
        foldChanges ? 'diagnostics.otherRanks' : 'diagnostics.sharedRanks',
        [replies.length - foldChanges],
      ),
      replies: replies.slice(foldChanges),
    },
  ].filter(group => group.replies.length)
})

/**
 * Match the account order in the surrounding comparison.
 */
const SIDES = ['current', 'previous'] as const

/**
 * Restore the unfiltered groups for this sort.
 */
function resetFilters() {
  query.value = ''
  minimum.value = ''
  maximum.value = ''
  section.value = 'allSections'
}
</script>

<template>
  <div
    v-if="comparison.shared"
    class="mt-1 space-y-1"
  >
    <p>
      {{
        i18n.t('diagnostics.rankSummary', [
          comparison.rankChanges,
          comparison.foldChanges,
        ])
      }}
    </p>
    <p v-if="comparison.unknownSources">
      {{ i18n.t('diagnostics.unverifiedSources', [comparison.unknownSources]) }}
    </p>
    <div class="grid min-w-0 gap-2 py-2">
      <Input
        v-model="query"
        :aria-label="i18n.t('diagnostics.replySearch')"
        :placeholder="i18n.t('diagnostics.replySearch')"
        type="search"
        autocomplete="off"
      />
      <div class="grid grid-cols-2 gap-2">
        <LabeledField
          v-slot="{ id }"
          :label="i18n.t('diagnostics.minGap')"
          ><Input
            v-model="minimum"
            :id
            type="number"
            min="0"
            inputmode="numeric"
        /></LabeledField>
        <LabeledField
          v-slot="{ id }"
          :label="i18n.t('diagnostics.maxGap')"
          ><Input
            v-model="maximum"
            :id
            type="number"
            min="0"
            inputmode="numeric"
        /></LabeledField>
      </div>
      <Select v-model="section">
        <SelectTrigger :aria-label="i18n.t('diagnostics.foldFilter')"
          ><SelectValue
        /></SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="value in FOLD_FILTERS"
            :key="value"
            :value
            >{{ i18n.t(`diagnostics.${value}`) }}</SelectItem
          >
        </SelectContent>
      </Select>
      <div class="flex flex-wrap items-center justify-between gap-1">
        <span role="status">{{
          i18n.t('diagnostics.matches', [matches.length, comparison.shared])
        }}</span>
        <Button
          @click="resetFilters"
          :disabled="!hasActiveFilters"
          size="sm"
          variant="ghost"
          >{{ i18n.t('diagnostics.clearFilters') }}</Button
        >
      </div>
    </div>
    <CollapsibleSection
      v-for="group in groups"
      :key="String(group.folded) + hasActiveFilters"
      :default-open="group.folded || hasActiveFilters"
      class="rounded-md bg-background"
      trigger-class="px-2 py-1.5 font-medium text-foreground"
    >
      <template #title>
        {{ group.label }}
      </template>
      <ul class="max-h-72 overflow-y-auto divide-y divide-border">
        <li
          v-for="reply in group.replies"
          :key="reply.id"
          class="p-2 space-y-1 tabular-nums"
        >
          <div class="flex flex-wrap items-center justify-between gap-x-2">
            <a
              :href="`https://x.com/i/status/${reply.id}`"
              target="_blank"
              rel="noopener noreferrer"
              class="break-all font-medium text-foreground underline underline-offset-2"
              >{{ reply.id }}</a
            >
            <span class="font-medium text-foreground">{{
              reply.gap
                ? i18n.t('diagnostics.rankGap', [reply.gap])
                : i18n.t('diagnostics.sameRank')
            }}</span>
          </div>
          <p class="wrap-break-word">
            <bdi class="font-medium text-foreground">{{
              reply.author
                ? `@${reply.author}`
                : i18n.t('diagnostics.unknownAuthor')
            }}</bdi>
            · <bdi>{{ reply.excerpt ?? i18n.t('diagnostics.noExcerpt') }}</bdi>
          </p>
          <div
            v-for="side in SIDES"
            :key="side"
            class="flex flex-wrap items-baseline gap-x-2"
          >
            <bdi class="break-all">@{{ viewers[side] }}</bdi>
            <strong class="text-foreground">#{{ reply[side].rank }}</strong>
            <span
              :class="{
                'font-medium text-amber-700 dark:text-amber-400':
                  reply[side].source === 'spamSection',
              }"
              >{{ i18n.t(`diagnostics.${reply[side].source}`) }}</span
            >
          </div>
        </li>
      </ul>
    </CollapsibleSection>
  </div>
</template>
