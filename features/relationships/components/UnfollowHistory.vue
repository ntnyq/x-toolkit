<script lang="ts" setup>
import { Check, Search } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { i18n } from '#i18n'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { ScrollArea } from '~/components/ui/scroll-area'
import { Switch } from '~/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '~/components/ui/table'
import { activeLocale } from '~/utils/language'
import {
  UNFOLLOW_OUTCOMES,
  UNFOLLOW_RETRY_GROUPS,
} from '../constants/following'
import { getRetryableUnfollows } from '../services/runUnfollow'
import { filterUnfollowHistory } from '../utils/unfollow'
import type { FollowingSnapshot, UnfollowOperation } from '../types/following'

/**
 * Retry controls for one viewer's local history.
 */
interface Props {
  /**
   * Current snapshot, including the newest operations first.
   */
  account: FollowingSnapshot
  /**
   * Block edits during a job or while preferences are loading.
   */
  disabled: boolean
  /**
   * Maximum number of profiles per batch.
   */
  limit: number
}

/**
 * Bind all selection changes to the displayed viewer.
 */
const props = defineProps<Props>()

/**
 * Send only validated rows in history order to the settings page.
 */
const emit = defineEmits<{
  retry: [items: UnfollowOperation[], scope?: 'selected' | 'all']
}>()

/**
 * Rendering more rows does not change the scope of Select all or Invert.
 */
const historyLimit = ref(20)
/**
 * Search within this viewer's stored handles.
 */
const query = ref('')
/**
 * Match any selected outcome. An empty list includes every result.
 */
const outcomes = ref<UnfollowOperation['outcome'][]>([])
/**
 * Show one eligible row per account without changing the search counts.
 */
const retryOnly = ref(false)
/**
 * Tokens identify exact attempts, so an old selection cannot authorize a newer attempt.
 */
const checked = ref(new Set<string>())

/**
 * A filtered retry must use the selected-accounts scope in the worker.
 */
const filtered = computed(
  () => retryOnly.value || !!query.value.trim() || outcomes.value.length > 0,
)
/**
 * Search all stored rows before applying the display limit.
 */
const history = computed(() =>
  filterUnfollowHistory(
    props.account.operations ?? [],
    query.value,
    outcomes.value,
  ),
)
/**
 * Determine eligibility before filtering so a hidden newer result still blocks stale retries.
 */
const retryable = computed(() => getRetryableUnfollows(props.account))
/**
 * Search the latest eligible attempt per account using the same filters as the table.
 */
const retryHistory = computed(() =>
  filterUnfollowHistory(retryable.value, query.value, outcomes.value),
)
/**
 * Selection includes matching accounts beyond the first page.
 */
const eligible = computed(() => retryHistory.value.matches)
/**
 * In retry-only mode the table and bulk actions share the same ordered rows.
 */
const matches = computed(() =>
  retryOnly.value ? eligible.value : history.value.matches,
)
/**
 * Keep both counts independent of the selected outcomes so each button
 * describes the full username search, including records outside the viewport.
 */
const resultFilters = computed(() => [
  {
    key: 'allResults' as const,
    active: !outcomes.value.length,
    records: history.value.total,
    accounts: retryHistory.value.total,
  },
  ...Object.values(UNFOLLOW_OUTCOMES).map(key => ({
    key,
    active: outcomes.value.includes(key),
    records: history.value.counts[key],
    accounts: retryHistory.value.counts[key],
  })),
])
/**
 * Use a set for constant-time membership checks on every displayed row.
 */
const eligibleTokens = computed(
  () => new Set(eligible.value.map(item => item.token)),
)
/**
 * Retain the same newest-first order regardless of checkbox click order.
 */
const selected = computed(() =>
  eligible.value.filter(item => checked.value.has(item.token)),
)
/**
 * The header reflects matching accounts across the entire history.
 */
const selectionState = computed(() =>
  selected.value.length === 0
    ? false
    : selected.value.length === eligible.value.length
      ? true
      : 'indeterminate',
)
/**
 * Type-specific shortcuts stay limited to one batch of displayed rows.
 */
const groups = computed(() => {
  if (filtered.value) {
    return []
  }

  const visible = new Set(matches.value.slice(0, historyLimit.value))

  return UNFOLLOW_RETRY_GROUPS.map(group => ({
    label: group.label,
    items: eligible.value
      .filter(item => visible.has(item) && item.outcome === group.outcome)
      .slice(0, props.limit),
  })).filter(group => group.items.length > 1)
})

/**
 * Select or clear every eligible identity, including older rows.
 * @param value - Whether all retryable attempts should be checked.
 */
function selectAll(value: boolean) {
  checked.value = value ? new Set(eligibleTokens.value) : new Set()
}

/**
 * Invert only eligible attempts and ignore superseded history rows.
 */
function invertSelection() {
  checked.value = new Set(
    eligible.value
      .filter(item => !checked.value.has(item.token))
      .map(item => item.token),
  )
}

/**
 * Update the exact attempt associated with a row.
 * @param token - Unique operation identifier.
 * @param value - New checkbox state.
 */
function toggleAttempt(token: string, value: boolean) {
  if (value) {
    checked.value.add(token)
  } else {
    checked.value.delete(token)
  }
}

/**
 * Replace the list so changing any result clears the previous row selection.
 * @param outcome - Result toggled by the user.
 */
function toggleOutcome(outcome: UnfollowOperation['outcome'] | 'allResults') {
  if (outcome === 'allResults') {
    outcomes.value = []

    return
  }

  outcomes.value = outcomes.value.includes(outcome)
    ? outcomes.value.filter(item => item !== outcome)
    : [...outcomes.value, outcome]
}

/**
 * Return to the complete history without retaining a previous selection.
 */
function clearFilters() {
  query.value = ''
  outcomes.value = []
  retryOnly.value = false
}

// Changing filters must not leave invisible selections in the next submission.
watch([() => props.account, query, outcomes, retryOnly], () => {
  checked.value.clear()
  historyLimit.value = 20
})
</script>

<template>
  <CollapsibleSection
    v-if="account.operations?.length"
    content-class="@container min-w-0"
    trigger-class="font-medium"
  >
    <template #title
      >{{ i18n.t('unfollow.history') }} ·
      {{ account.operations.length }}</template
    >
    <div class="flex flex-wrap items-center gap-2 pt-3">
      <div class="relative min-w-0 flex-1 basis-36 @max-lg:basis-full">
        <Search
          aria-hidden="true"
          class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          v-model="query"
          :aria-label="i18n.t('unfollow.search')"
          :placeholder="i18n.t('unfollow.search')"
          type="search"
          class="pl-9"
        />
      </div>
      <Label class="flex cursor-pointer items-center gap-2 @max-lg:mr-auto">
        <Switch
          v-model="retryOnly"
          :aria-label="i18n.t('unfollow.retryOnly')"
        />
        {{ i18n.t('unfollow.retryOnly') }}
      </Label>
      <Button
        @click="clearFilters"
        v-if="filtered"
        size="sm"
        variant="ghost"
        >{{ i18n.t('unfollow.clearFilters') }}</Button
      >
    </div>
    <div
      :aria-label="i18n.t('unfollow.result')"
      role="group"
      class="grid grid-cols-2 @sm:grid-cols-3 @2xl:grid-cols-6 gap-1.5 pt-2 tabular-nums"
    >
      <Button
        @click="toggleOutcome(filter.key)"
        v-for="filter in resultFilters"
        :key="filter.key"
        :aria-pressed="filter.active"
        :variant="filter.active ? 'default' : 'outline'"
        class="h-auto min-w-0 flex-col gap-1 px-1 py-2 whitespace-normal has-[>svg]:px-1"
        size="sm"
      >
        <span class="flex flex-wrap items-center justify-center gap-1">
          <Check
            v-if="filter.active"
            aria-hidden="true"
            class="size-3.5"
          />
          {{ i18n.t(`unfollow.${filter.key}`) }}
          <span class="rounded-sm bg-current/10 px-1.5 text-xs">{{
            filter.records
          }}</span>
        </span>
        <span class="text-xs font-normal opacity-80">{{
          i18n.t('unfollow.retryCount', [String(filter.accounts)])
        }}</span>
      </Button>
    </div>
    <p
      v-if="filtered"
      role="status"
      class="pt-2 text-xs text-muted-foreground tabular-nums"
    >
      {{
        i18n.t('unfollow.matches', [
          String(matches.length),
          String(eligible.length),
        ])
      }}
    </p>
    <div
      v-if="eligible.length"
      class="grid gap-2 py-3"
    >
      <p class="text-xs/5 text-muted-foreground">
        {{ i18n.t('unfollow.retryHint') }}
      </p>
      <div class="flex flex-wrap items-center gap-1.5">
        <Button
          @click="selectAll(selectionState !== true)"
          :disabled
          size="sm"
          variant="outline"
          >{{
            i18n.t(
              selectionState === true
                ? 'unfollow.clearChecks'
                : 'unfollow.selectAll',
            )
          }}</Button
        >
        <Button
          @click="invertSelection"
          :disabled
          size="sm"
          variant="outline"
          >{{ i18n.t('unfollow.invert') }}</Button
        >
        <span
          class="mr-auto text-xs text-muted-foreground tabular-nums"
          role="status"
          >{{
            i18n.t('relationships.selected', [String(selected.length)])
          }}</span
        >
        <Button
          @click="emit('retry', selected, 'selected')"
          v-if="selected.length"
          :disabled
          size="sm"
          >{{
            i18n.t('unfollow.retrySelected', [String(selected.length)])
          }}</Button
        >
        <template v-else>
          <Button
            @click="emit('retry', group.items)"
            v-for="group in groups"
            :key="group.label"
            :disabled
            size="sm"
            variant="outline"
            >{{ i18n.t(group.label, [String(group.items.length)]) }}</Button
          >
          <Button
            @click="emit('retry', eligible, filtered ? 'selected' : 'all')"
            :disabled
            size="sm"
            >{{
              i18n.t(filtered ? 'unfollow.retryMatches' : 'unfollow.retryAll', [
                String(eligible.length),
              ])
            }}</Button
          >
        </template>
      </div>
    </div>
    <ScrollArea
      :key="JSON.stringify([query, outcomes, retryOnly])"
      :class="{ 'mt-3': !eligible.length }"
      class="min-w-0 max-h-[clamp(15rem,42dvh,32rem)] rounded-lg border [&_[data-slot=scroll-area-viewport]>div]:block!"
    >
      <Table
        :aria-label="i18n.t('unfollow.history')"
        class="table-fixed"
      >
        <TableHeader class="sticky top-0 z-10 bg-muted text-xs"
          ><TableRow>
            <TableHead class="w-9 pl-3"
              ><Checkbox
                @update:model-value="selectAll($event === true)"
                :aria-label="i18n.t('unfollow.selectAll')"
                :model-value="selectionState"
                :disabled="disabled || !eligible.length"
            /></TableHead>
            <TableHead>{{ i18n.t('relationships.handle') }}</TableHead>
            <TableHead class="w-24 @lg:w-32 whitespace-normal">{{
              i18n.t('unfollow.result')
            }}</TableHead>
            <TableHead class="hidden @lg:table-cell w-44">{{
              i18n.t('unfollow.attemptTime')
            }}</TableHead>
            <TableHead class="w-16 @lg:w-24 text-right pr-3">{{
              i18n.t('relationships.actions')
            }}</TableHead>
          </TableRow></TableHeader
        >
        <TableBody>
          <TableRow v-if="!matches.length"
            ><TableCell
              colspan="5"
              class="py-6 text-center text-muted-foreground whitespace-normal"
              >{{ i18n.t('unfollow.noMatches') }}</TableCell
            ></TableRow
          >
          <TableRow
            v-for="item in matches.slice(0, historyLimit)"
            :key="item.token"
            :data-state="checked.has(item.token) ? 'selected' : undefined"
          >
            <TableCell class="pl-3">
              <Checkbox
                @update:model-value="toggleAttempt(item.token, $event === true)"
                v-if="eligibleTokens.has(item.token)"
                :aria-label="`@${item.handle}`"
                :disabled
                :model-value="checked.has(item.token)"
              />
            </TableCell>
            <TableCell class="whitespace-normal">
              <span class="font-medium break-all">@{{ item.handle }}</span>
              <time
                class="mt-0.5 block text-xs text-muted-foreground tabular-nums @lg:hidden"
                >{{ new Date(item.at).toLocaleString(activeLocale) }}</time
              >
            </TableCell>
            <TableCell>
              <Badge
                :class="{
                  'bg-destructive/10 text-destructive':
                    item.outcome === 'failed',
                  'bg-amber-500/10 text-amber-800 dark:text-amber-300':
                    item.outcome === 'unconfirmed',
                  'bg-orange-500/10 text-orange-800 dark:text-orange-300':
                    item.outcome === 'limited',
                  'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300':
                    item.outcome === 'success',
                }"
                variant="secondary"
                class="max-w-full whitespace-normal text-left"
                >{{ i18n.t(`unfollow.${item.outcome}`) }}</Badge
              >
            </TableCell>
            <TableCell
              class="hidden @lg:table-cell text-xs text-muted-foreground tabular-nums"
              ><time>{{
                new Date(item.at).toLocaleString(activeLocale)
              }}</time></TableCell
            >
            <TableCell class="text-right pr-3">
              <Button
                @click="emit('retry', [item])"
                v-if="eligibleTokens.has(item.token)"
                :disabled
                :aria-label="i18n.t('unfollow.retryAccount', [item.handle])"
                size="xs"
                variant="outline"
                >{{ i18n.t('common.retry') }}</Button
              >
              <span
                v-else
                class="text-muted-foreground"
                >—</span
              >
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </ScrollArea>
    <Button
      @click="historyLimit += 20"
      v-if="matches.length > historyLimit"
      variant="outline"
      size="sm"
      class="mt-2 w-full"
      >{{ i18n.t('relationships.more') }}</Button
    >
  </CollapsibleSection>
</template>
