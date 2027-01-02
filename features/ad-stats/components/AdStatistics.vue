<script lang="ts" setup>
import { ChevronRight, Ellipsis, Eye, EyeOff, Trash2 } from '@lucide/vue'
import { DialogTrigger } from 'reka-ui'
import { computed, onScopeDispose, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { Switch } from '~/components/ui/switch'
import { PREFERENCE_HASHES } from '~/features/preferences/constants/sections'
import { activeLocale } from '~/utils/language'
import {
  AD_MATCHES,
  AD_OBSERVE_KEY,
  AD_REVIEW_KEY,
  AD_REVIEW_MS,
  AD_STATS_KEY,
} from '../constants/counters'
import { AD_MESSAGES } from '../constants/messages'
import { readAdCounts } from '../utils/model'
import AdDiagnostics from './AdDiagnostics.vue'
import ReviewCountdown from './ReviewCountdown.vue'
import type { AdCounts } from '../types'

/**
 * Filter and review state shared with the cleanup settings.
 */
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

/**
 * Use the active cleanup configuration to determine available actions.
 */
const props = defineProps<Props>()

/**
 * A direct link opens the diagnostics once. Subsequent visits use the overview.
 */
const shouldOpenDiagnostics =
  location.hash === PREFERENCE_HASHES.cleanupStatistics

if (shouldOpenDiagnostics) {
  history.replaceState(history.state, '', '#interface-cleanup')
}

/**
 * Counters from session storage across currently open X tabs.
 */
const session = shallowRef<AdCounts>({})
/**
 * Cumulative counters retained in local storage across browser sessions.
 */
const total = shallowRef<AdCounts>({})
/**
 * Show the error state after a failed read or update.
 */
const hasFailed = shallowRef(false)
/**
 * Prevent overlapping changes while a statistics action is pending.
 */
const isBusy = shallowRef(false)

/**
 * Count actual hides without evaluating the dialog's diagnostic tables.
 */
const totals = computed(() =>
  (['session', 'total'] as const).map(column => {
    const counts = column === 'session' ? session.value : total.value

    return {
      column,
      count: AD_MATCHES.reduce((sum, key) => sum + (counts[key] ?? 0), 0),
    }
  }),
)

/**
 * Keep the exit switch available after a user pauses cleanup.
 */
const isObservationDisabled = computed(
  () =>
    isBusy.value || !!props.reviewUntil || (!props.enabled && !props.observing),
)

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
    hasFailed.value = true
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
  isBusy.value = true
  hasFailed.value = false

  try {
    if (action === 'clear') {
      hasFailed.value =
        (await browser.runtime.sendMessage({ type: AD_MESSAGES.clearAdStats }))
        !== true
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
    hasFailed.value = true
  } finally {
    isBusy.value = false
  }
}
</script>

<template>
  <Card class="gap-3 p-4 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-semibold">{{ i18n.t('adStats.title') }}</h3>
      <DropdownMenu>
        <DropdownMenuTrigger as-child
          ><Button
            :aria-label="i18n.t('common.more')"
            variant="ghost"
            size="icon-sm"
            ><Ellipsis aria-hidden="true" /></Button
        ></DropdownMenuTrigger>
        <DropdownMenuContent align="end"
          ><DropdownMenuItem
            @select="update('clear')"
            :disabled="
              isBusy
              || !(Object.keys(session).length || Object.keys(total).length)
            "
            variant="destructive"
            ><Trash2 aria-hidden="true" />{{
              i18n.t('adStats.clear')
            }}</DropdownMenuItem
          ></DropdownMenuContent
        >
      </DropdownMenu>
    </div>
    <div class="grid grid-cols-2 gap-3">
      <div
        v-for="{ column, count } in totals"
        :key="column"
        class="rounded-lg bg-muted/60 px-3 py-2"
      >
        <span class="text-xs text-muted-foreground">{{
          i18n.t(`adStats.${column}`)
        }}</span>
        <strong class="block text-xl tabular-nums">{{
          count.toLocaleString(activeLocale)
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
        :disabled="isObservationDisabled"
      />
    </div>
    <div
      v-if="reviewUntil"
      class="flex flex-wrap items-center gap-3 border-t pt-3"
    >
      <ReviewCountdown :until="reviewUntil" />
      <Button
        @click="update('review')"
        :disabled="isBusy"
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
    <div class="border-t pt-2">
      <Dialog :default-open="shouldOpenDiagnostics">
        <DialogTrigger as-child
          ><Button
            variant="ghost"
            class="h-auto w-full justify-between whitespace-normal text-start"
            >{{ i18n.t('adStats.review')
            }}<ChevronRight aria-hidden="true" /></Button
        ></DialogTrigger>
        <DialogContent
          :aria-describedby="undefined"
          class="flex max-h-[80dvh] flex-col gap-3 overflow-y-auto p-3 sm:max-w-2xl sm:p-6"
        >
          <DialogTitle class="pe-7">{{ i18n.t('adStats.review') }}</DialogTitle>
          <AdDiagnostics
            :session
            :total
          />
        </DialogContent>
      </Dialog>
    </div>
    <div
      v-if="!observing && !reviewUntil"
      class="grid gap-2"
    >
      <Button
        @click="update('review')"
        :disabled="isBusy || !enabled"
        variant="outline"
        class="h-auto max-w-full whitespace-normal"
      >
        <Eye aria-hidden="true" />{{ i18n.t('adStats.start') }}
      </Button>
      <p class="min-w-40 flex-1 text-xs text-muted-foreground">
        {{ i18n.t('adStats.hint') }}
      </p>
    </div>
    <p
      v-if="hasFailed"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
  </Card>
</template>
