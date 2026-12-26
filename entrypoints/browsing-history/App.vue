<script lang="ts" setup>
import { ArrowUp, Bookmark, LocateFixed } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { i18n } from '#i18n'
import EmptyState from '~/components/shared/EmptyState.vue'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Button } from '~/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Skeleton } from '~/components/ui/skeleton'
import { Toaster } from '~/components/ui/sonner'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import HistoryAccount from '~/features/browsing-history/components/HistoryAccount.vue'
import HistoryFilters from '~/features/browsing-history/components/HistoryFilters.vue'
import HistoryItem from '~/features/browsing-history/components/HistoryItem.vue'
import { useBrowsingHistory } from '~/features/browsing-history/composables/useBrowsingHistory'
import { formatDay } from '~/features/browsing-history/utils/filters'
import type { Visit } from '~/schemas/browsing-history/model'

/**
 * Shared theme variables for this extension page.
 */
const { themeStyle } = useTheme()

/**
 * Mount point for dialogs inheriting the page theme.
 */
const overlayRef = useTemplateRef('overlayRef')

provideOverlayTarget(overlayRef)
/**
 * Timeline state, actions and account selection.
 */
const {
  viewerId,
  accounts,
  account,
  isReady,
  hasError,
  refresh,
  page,
  isLoadingVisits,
  filters,
  hasActiveFilters,
  loadVisits,
  openVisit,
  toggleRecordingPaused,
  resetFiltersAndScrollToTop,
  requestError,
  actionError,
  hasNewVisits,
  removal,
  prepareRemoval,
  remove,
} = useBrowsingHistory()

/**
 * Reading position chosen for the current account.
 */
const selectedSource = shallowRef<Visit['source']>()

/**
 * Consent, pause or connection state for the selected account.
 */
const recordingLabel = computed(() => {
  if (!account.value?.enabled) {
    return i18n.t('browsingHistory.off')
  }

  if (!account.value.connected && !account.value.paused) {
    return i18n.t('browsingHistory.disconnected')
  }

  return i18n.t(
    account.value.paused ? 'browsingHistory.pausing' : 'browsingHistory.active',
  )
})

/**
 * Distinguishes a filtered miss from an empty account.
 */
const emptyTitle = computed(() =>
  hasActiveFilters.value
    ? i18n.t('archive.empty')
    : i18n.t(
        account.value?.enabled
          ? 'browsingHistory.empty'
          : 'browsingHistory.off',
      ),
)
/**
 * Guidance for recording the first visit.
 */
const emptyHelp = computed(() =>
  hasActiveFilters.value
    ? undefined
    : i18n.t(
        account.value?.enabled
          ? 'browsingHistory.emptyHelp'
          : 'browsingHistory.privacyHelp',
      ),
)

/**
 * Account-specific deep link into the history category.
 */
const settings = computed(
  () =>
    `/options.html${
      viewerId.value ? `?viewer=${viewerId.value}` : ''
    }#browsing-history`,
)
/**
 * Entries grouped by recorded calendar date in query order.
 */
const groups = computed(() => {
  const days = new Map<string, Visit[]>()

  for (const visit of page.value?.visits ?? []) {
    const list = days.get(visit.day) ?? []

    list.push(visit)
    days.set(visit.day, list)
  }

  return days
})

/**
 * Selected reading position or the most recently credited source.
 */
const position = computed(
  () =>
    page.value?.positions.find(visit => visit.source === selectedSource.value)
    ?? page.value?.positions[0],
)

/**
 * Month and day formatted using the extension language.
 */
const dateFormat = computed(
  () =>
    new Intl.DateTimeFormat(i18n.t('extension.language'), {
      month: 'short',
      day: 'numeric',
    }),
)

/**
 * Translation lookup for this view.
 */
const { t } = i18n

/**
 * Selects a reading position offered by the current account.
 *
 * @param value - Source selected from the available reading positions.
 */
function selectSource(value: unknown) {
  const mark = page.value?.positions.find(visit => visit.source === value)

  if (mark) {
    selectedSource.value = mark.source
  }
}

/**
 * Reloads account preferences before retrying the timeline query.
 */
async function retry() {
  await refresh()
  await loadVisits()
}

/**
 * Relative heading for today and yesterday only.
 */
function dayLabel(day: string) {
  if (day === formatDay()) {
    return i18n.t('archive.today')
  }

  if (day === formatDay(Date.now(), -1)) {
    return i18n.t('browsingHistory.yesterday')
  }

  return ''
}

/**
 * Shows playback time when ordering by plays and visit time otherwise.
 */
function eventTime(visit: Visit) {
  return filters.value.behavior === 'played'
    ? (visit.played ?? visit.last)
    : visit.last
}

/**
 * Copies a canonical post URL and reports clipboard failures.
 */
async function copy(url: string) {
  try {
    await navigator.clipboard.writeText(url)
    toast.success(i18n.t('browsingHistory.copied'))
  } catch {
    toast.error(i18n.t('errors.actionFailed'))
  }
}

watch(viewerId, () => {
  selectedSource.value = undefined
})
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background font-sans text-foreground"
  >
    <SurfaceHeader
      :title="t('extension.name')"
      class="border-b p-4 sm:px-8"
    >
      <Button
        :href="settings"
        target="_blank"
        rel="noreferrer"
        as="a"
        variant="ghost"
        size="sm"
        class="text-xs"
        ><UiIcon name="settings" />{{ t('browsingHistory.settings') }}</Button
      >
    </SurfaceHeader>
    <div class="mx-auto max-w-232.5 px-4 py-6 sm:px-5 sm:py-10">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3">
        <h2 class="text-2xl font-semibold">{{ t('browsingHistory.title') }}</h2>
        <HistoryAccount
          v-model="viewerId"
          v-if="accounts.length"
          :accounts
        />
        <div
          v-if="account"
          class="ml-auto flex flex-wrap items-center gap-4 text-xs text-muted-foreground"
        >
          <span class="flex items-center gap-1.5"
            ><span
              :class="
                account.enabled && account.connected && !account.paused
                  ? 'bg-emerald-600'
                  : 'bg-muted-foreground'
              "
              class="size-1.5 rounded-full"
            />{{ recordingLabel }}</span
          >
          <Button
            @click="toggleRecordingPaused"
            v-if="account.enabled"
            variant="outline"
            size="sm"
            class="text-xs text-foreground"
            ><UiIcon :name="account.paused ? 'play' : 'pause'" />{{
              t(
                account.paused
                  ? 'browsingHistory.resume'
                  : 'browsingHistory.pause',
              )
            }}</Button
          >
        </div>
      </div>
      <div
        v-if="hasError || requestError"
        role="alert"
        class="flex flex-wrap items-center gap-3 py-4 text-sm text-destructive"
      >
        {{ requestError || t('archive.storage')
        }}<Button
          @click="retry"
          variant="outline"
          size="sm"
          >{{ t('common.retry') }}</Button
        >
      </div>
      <EmptyState
        v-if="isReady && !account && !hasError"
        :title="
          t(
            accounts.length
              ? 'browsingHistory.account'
              : 'browsingHistory.unknown',
          )
        "
        :description="t('browsingHistory.privacyHelp')"
        icon="history"
      >
        <Button
          as="a"
          href="https://x.com/home"
          target="_blank"
          rel="noreferrer"
          >{{ t('common.openX') }}</Button
        >
      </EmptyState>
      <template v-if="account">
        <div class="sticky top-0 z-10 bg-background">
          <HistoryFilters v-model="filters" />
          <div
            v-if="hasActiveFilters || hasNewVisits"
            class="flex flex-wrap items-center justify-between gap-2 py-2 text-xs text-muted-foreground"
          >
            <span>{{ t('browsingHistory.count', [page?.total ?? 0]) }}</span>
            <Button
              @click="loadVisits()"
              v-if="hasNewVisits"
              size="sm"
              variant="secondary"
              >{{ t('browsingHistory.new') }}</Button
            >
            <Button
              @click="resetFiltersAndScrollToTop"
              size="sm"
              variant="ghost"
              class="text-xs"
              ><ArrowUp />{{ t('browsingHistory.latest') }}</Button
            >
          </div>
          <p
            v-if="actionError"
            role="alert"
            class="py-2 text-sm text-destructive"
          >
            {{ actionError }}
          </p>
        </div>
        <div
          v-if="!page && isLoadingVisits"
          role="status"
          class="space-y-4 py-5"
        >
          <span class="sr-only">{{ t('common.loading') }}</span
          ><Skeleton
            v-for="n in 3"
            :key="n"
            class="h-20"
          />
        </div>
        <EmptyState
          v-else-if="page && !page.visits.length"
          :title="emptyTitle"
          :description="emptyHelp"
          icon="history"
          class="mt-10"
        >
          <Button
            @click="resetFiltersAndScrollToTop"
            v-if="hasActiveFilters"
            variant="outline"
            >{{ t('archive.clear') }}</Button
          >
          <Button
            v-else-if="account.enabled"
            as="a"
            href="https://x.com/home"
            target="_blank"
            rel="noreferrer"
            >{{ t('common.openX') }}</Button
          >
          <HintTooltip
            v-else
            :text="t('browsingHistory.startHint')"
            ><Button
              :href="settings"
              target="_blank"
              rel="noreferrer"
              as="a"
              >{{ t('browsingHistory.start') }}</Button
            ></HintTooltip
          >
        </EmptyState>
        <section
          v-for="([day, visits], index) in groups"
          :key="day"
          class="mt-5"
        >
          <div class="flex flex-wrap items-center gap-3 border-b pb-3">
            <h3
              v-if="dayLabel(day)"
              class="font-semibold"
            >
              {{ dayLabel(day) }}
            </h3>
            <time class="text-sm text-muted-foreground">{{
              dateFormat.format(new Date(`${day}T12:00:00`))
            }}</time>
            <div
              v-if="!index && position && !hasActiveFilters"
              class="ml-auto flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
            >
              <Bookmark class="size-3.5" />
              <Select
                @update:model-value="selectSource"
                v-if="page && page.positions.length > 1"
                :model-value="position.source"
              >
                <SelectTrigger
                  :aria-label="t('browsingHistory.last')"
                  class="h-8 w-auto max-w-32 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem
                    v-for="mark in page.positions"
                    :key="mark.source"
                    :value="mark.source"
                  >
                    {{
                      t(
                        mark.source === 'search'
                          ? 'browsingHistory.searchSource'
                          : `browsingHistory.${mark.source}`,
                      )
                    }}
                  </SelectItem>
                </SelectContent>
              </Select>
              <a
                :href="`https://x.com/i/status/${position.postId}`"
                target="_blank"
                rel="noreferrer"
                class="wrap-anywhere hover:underline"
                >{{ t('browsingHistory.last') }}
                {{
                  position.author ? `@${position.author}` : position.postId
                }}</a
              >
              <Button
                @click="openVisit(position, { locate: true })"
                size="sm"
                variant="ghost"
                class="text-xs text-foreground"
                ><LocateFixed />{{ t('browsingHistory.locate') }}</Button
              >
            </div>
          </div>
          <HistoryItem
            @author="filters = { ...filters, query: $event }"
            @select="openVisit(visit)"
            @copy="copy"
            @remove="prepareRemoval(visit, { allDays: $event })"
            v-for="visit in visits"
            :key="visit.postId"
            :visit
            :query="filters.query"
            :time="eventTime(visit)"
            :first="page?.visits[0] === visit"
            :tasks="page?.tasks ?? []"
          />
        </section>
        <Button
          @click="loadVisits({ append: true })"
          v-if="page?.cursor"
          :disabled="isLoadingVisits"
          class="mt-6 w-full"
          variant="outline"
          >{{ t('archive.older') }}</Button
        >
      </template>
    </div>
    <Dialog
      @update:open="!$event && (removal = undefined)"
      :open="!!removal"
    >
      <DialogContent v-if="removal && account"
        ><DialogTitle>{{
          t(
            removal.range.from
              ? 'browsingHistory.remove'
              : 'browsingHistory.removeAll',
          )
        }}</DialogTitle
        ><DialogDescription
          >{{ removal.range.from }} · {{ removal.range.postId }}<br />{{
            t('browsingHistory.confirm', [account.handle, removal.expected])
          }}
          {{ t('browsingHistory.privacyHelp') }}</DialogDescription
        >
        <p
          v-if="requestError"
          role="alert"
        >
          {{ requestError }}
        </p>
        <div class="flex justify-end gap-2">
          <Button
            @click="removal = undefined"
            variant="outline"
            >{{ t('common.cancel') }}</Button
          ><Button
            @click="remove"
            variant="destructive"
            >{{ t('browsingHistory.clear') }}</Button
          >
        </div></DialogContent
      >
    </Dialog>
    <Toaster />
    <div ref="overlayRef" />
  </main>
</template>
