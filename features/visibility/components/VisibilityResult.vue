<script lang="ts" setup>
import { ArrowUpDown, List, MessageCircle } from '@lucide/vue'
import { i18n } from '#i18n'
import StatusBadge from '~/components/StatusBadge.vue'
import { getSearchNote } from '../utils/checks'
import type { summarizeResults } from '../utils/results'

defineProps<{
  /**
   * One viewer's search and reply evidence for the selected sample.
   */
  row: ReturnType<typeof summarizeResults> & {
    /**
     * Viewer handle when identified by X.
     */
    viewer?: string
    /**
     * Exact username match, absent until a response is observed.
     */
    suggested?: boolean
  }
  /**
   * Distinguish unavailable parent conversations from missing reply samples.
   */
  missingParentReason: 'hybrid.noParents' | 'automatic.noReplies'
  /**
   * A stopped run may have only a step error and no usable observations.
   * @default false
   */
  issuesOnly?: boolean
}>()

/**
 * Wrap the coverage indicator after 20 sampled posts.
 */
const SEGMENTS_PER_ROW = 20
</script>

<template>
  <article class="rounded-xl border bg-card wrap-anywhere">
    <header
      class="flex flex-wrap items-center justify-between gap-2 rounded-t-xl bg-muted px-4 py-3"
    >
      <strong>{{
        row.viewer ? `@${row.viewer}` : i18n.t('checks.unknownViewer')
      }}</strong>
      <slot name="meta" />
    </header>
    <dl
      v-if="!issuesOnly"
      class="divide-y px-3 sm:px-4"
    >
      <div class="flex items-center justify-between gap-3 py-3">
        <dt class="flex items-center gap-2">
          <UiIcon
            name="search"
            class="size-4"
          />
          {{ i18n.t('checks.suggestion') }}
        </dt>
        <dd class="max-w-[55%] text-end">
          <StatusBadge v-if="row.suggested === undefined">{{
            i18n.t('automatic.noSuggestion')
          }}</StatusBadge>
          <StatusBadge
            v-else
            :variant="row.suggested ? 'success' : 'warning'"
          >
            {{ i18n.t(row.suggested ? 'checks.visible' : 'checks.missing') }}
          </StatusBadge>
        </dd>
      </div>
      <div
        class="grid grid-cols-[minmax(0,1fr)_fit-content(55%)] items-start gap-2 py-3 sm:grid-cols-[minmax(9rem,1fr)_2fr_minmax(9rem,1fr)] sm:gap-4"
      >
        <dt class="flex items-center gap-2">
          <List
            class="size-4 shrink-0"
            aria-hidden="true"
          />{{ i18n.t('hybrid.posts') }}
        </dt>
        <dd
          v-if="row.latest && row.total"
          class="contents"
        >
          <div
            class="col-span-full row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1"
          >
            <div
              :style="{
                gridTemplateColumns: `repeat(${Math.min(row.total, SEGMENTS_PER_ROW)}, minmax(0, 1fr))`,
              }"
              aria-hidden="true"
              class="grid min-h-5 content-center gap-0.5"
            >
              <span
                v-for="index in row.total"
                :key="index"
                :class="
                  index <= row.hits
                    ? 'bg-[light-dark(#2474df,#60a5fa)]'
                    : 'bg-input'
                "
                class="h-2 rounded-xs"
              />
            </div>
            <p class="mt-1 text-xs text-muted-foreground">
              <slot name="search-note">{{
                i18n.t(getSearchNote(row.hits, row.total, row.latest.complete))
              }}</slot>
            </p>
          </div>
          <StatusBadge
            :variant="row.hits === row.total ? 'success' : 'info'"
            class="col-start-2 row-start-1 justify-self-end tabular-nums sm:col-start-3"
          >
            {{ i18n.t('checks.visible') }} {{ row.hits }} / {{ row.total }}
          </StatusBadge>
        </dd>
        <dd
          v-else
          class="col-start-2 text-end justify-self-end sm:col-start-3"
        >
          <StatusBadge>{{
            i18n.t(row.total ? 'hybrid.noLatest' : 'automatic.noPosts')
          }}</StatusBadge>
        </dd>
      </div>
      <div class="flex items-center justify-between gap-3 py-3">
        <dt class="flex items-center gap-2">
          <MessageCircle
            class="size-4 shrink-0"
            aria-hidden="true"
          />{{ i18n.t('hybrid.direct') }}
        </dt>
        <dd class="max-w-[55%] text-end">
          <StatusBadge
            v-if="row.knownReplies"
            :variant="
              row.visibleReplies === row.knownReplies ? 'success' : 'warning'
            "
          >
            {{ i18n.t('checks.visible') }} {{ row.visibleReplies }} /
            {{ row.knownReplies }}
          </StatusBadge>
          <StatusBadge v-else>{{
            i18n.t(
              row.replies.length
                ? 'hybrid.partialReplies'
                : missingParentReason,
            )
          }}</StatusBadge>
        </dd>
      </div>
      <div class="flex items-center justify-between gap-3 py-3">
        <dt class="flex items-center gap-2">
          <ArrowUpDown
            class="size-4 shrink-0"
            aria-hidden="true"
          />{{ i18n.t('hybrid.order') }}
        </dt>
        <dd class="max-w-[55%] text-end">
          <StatusBadge
            v-if="row.comparableReplies"
            variant="info"
            >{{
              i18n.t('hybrid.compared', [row.comparableReplies])
            }}</StatusBadge
          >
          <StatusBadge v-else>{{
            i18n.t(
              row.replies.length
                ? 'hybrid.noPositions'
                : 'diagnostics.unavailable',
            )
          }}</StatusBadge>
        </dd>
      </div>
    </dl>
    <slot />
  </article>
</template>
