<script lang="ts" setup>
import { HardDrive, ShieldCheck } from '@lucide/vue'
import { refDebounced } from '@vueuse/core'
import * as v from 'valibot'
import { i18n } from '#i18n'
import DateRangePicker from '~/components/shared/DateRangePicker.vue'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import IconButton from '~/components/shared/IconButton.vue'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog'
import { Field } from '~/components/ui/field'
import { Label } from '~/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Switch } from '~/components/ui/switch'
import { clearReadRecords } from '~/features/browsing'
import {
  changeHistory,
  formatDay,
  HistoryAccount,
  requestHistory,
  useHistoryAccounts,
} from '~/features/browsing-history'
import { HISTORY_FIELDS } from '~/schemas/browsing-history/changes'
import { HISTORY_MESSAGES } from '~/schemas/browsing-history/messageTypes'
import HistoryFields from './HistoryFields.vue'
import type { HistoryField } from '~/schemas/browsing-history/changes'
import type {
  BrowsingHistoryPreferences,
  VisitRange,
} from '~/schemas/browsing-history/model'

/**
 * Accounts discovered from X and saved local preferences.
 */
const {
  account,
  accounts,
  viewerId,
  preferences,
  visitRevision,
  refresh,
  hasError,
  isReady,
} = useHistoryAccounts({ isSettingsPage: true })

/**
 * Pending confirmation, or undefined while the dialog is closed.
 */
const mode = shallowRef<'enable' | 'disable' | 'cleanup' | 'retention'>()
/**
 * Temporary choices kept separate from the applied settings.
 */
const draft = shallowRef<BrowsingHistoryPreferences>()
/**
 * Prevents concurrent updates to the same preference revision.
 */
const isBusy = shallowRef(false)
/**
 * Localized persistence or preview error for this account.
 */
const requestError = shallowRef('')
/**
 * Total retained daily entries for the selected account.
 */
const count = shallowRef(0)
/**
 * Preview count rechecked in the deletion transaction.
 */
const expected = shallowRef<number>()
/**
 * Date preset used by the current draft.
 */
const period = shallowRef('all')
/**
 * Inclusive local start date for custom cleanup.
 */
const from = shallowRef(formatDay())
/**
 * Inclusive local end date for custom cleanup.
 */
const to = shallowRef(formatDay())
/**
 * The entries option clears whole visits. Other choices remove only the selected field.
 */
const field = shallowRef<'entries' | HistoryField>('entries')

/**
 * Optional removal of this account's read marks during full cleanup.
 */
const shouldClearMarks = shallowRef(false)

/**
 * Heading identifying the action awaiting confirmation.
 */
const dialogTitle = computed(() => {
  if (mode.value === 'enable') {
    return i18n.t('browsingHistory.enable')
  }

  if (mode.value === 'retention') {
    return i18n.t('browsingHistory.retention')
  }

  return i18n.t(
    mode.value === 'disable'
      ? 'browsingHistory.record'
      : 'browsingHistory.cleanup',
  )
})

/**
 * Final action label, including the combined disable and clear operation.
 */
const confirmLabel = computed(() => {
  if (mode.value === 'enable') {
    return i18n.t('browsingHistory.enable')
  }

  return i18n.t(
    mode.value === 'disable'
      ? 'browsingHistory.disableClear'
      : 'browsingHistory.clear',
  )
})

/**
 * Disables destructive actions while a fresh preview is pending.
 */
const isBlocked = computed(
  () =>
    isBusy.value
    || expected.value === undefined
    || (!expected.value && mode.value === 'cleanup'),
)
/**
 * Preview and deletion bounds, including newly expired days after a retention change.
 */
const range = computed<VisitRange>(() => {
  if (
    (mode.value === 'retention'
      || (mode.value === 'enable'
        && preferences.value?.revision
        && draft.value
        && draft.value.days < preferences.value.days))
    && draft.value
  ) {
    return {
      to: formatDay(Date.now(), -draft.value.days),
    }
  }

  if (mode.value === 'cleanup' && period.value === 'today') {
    return {
      from: formatDay(),
      to: formatDay(),
    }
  }

  if (mode.value === 'cleanup' && period.value === 'custom') {
    return {
      from: from.value,
      to: to.value,
    }
  }

  return {}
})

/**
 * Whether the inclusive custom date range can be applied.
 */
const isValid = computed(
  () =>
    period.value !== 'custom'
    || (!!from.value && !!to.value && from.value <= to.value),
)
/**
 * Closing the confirmation dialog discards its pending action.
 */
const isDialogOpen = computed({
  get: () => !!mode.value,
  set(value: boolean) {
    if (!value) {
      mode.value = undefined
    }
  },
})

/**
 * Coalesces timeline bursts for 160 ms, with a maximum debounce delay of one second.
 */
const countRevision = refDebounced(visitRevision, 160, { maxWait: 1000 })

/**
 * Translation lookup for this view.
 */
const { t } = i18n

/**
 * Apply the selected calendar days without converting them to UTC.
 * @param first - Inclusive start date.
 * @param last - Inclusive end date.
 */
function setDateRange(first: string, last: string) {
  from.value = first
  to.value = last
}

/**
 * Starts a confirmation with a copy of the current account preferences.
 */
function promptChange(
  action: NonNullable<typeof mode.value>,
  patch: Partial<BrowsingHistoryPreferences> = {},
) {
  if (!preferences.value) {
    return
  }

  draft.value = { ...preferences.value, ...patch }
  period.value = 'all'
  field.value = 'entries'
  requestError.value = ''
  shouldClearMarks.value = false
  mode.value = action
}

/**
 * Commits the confirmed change and reloads the stored revision after success or failure.
 */
async function save(prefs: BrowsingHistoryPreferences, clear = false) {
  if (isBusy.value || prefs.viewerId !== viewerId.value) {
    return
  }

  isBusy.value = true
  requestError.value = ''

  try {
    if (mode.value === 'cleanup') {
      if (expected.value === undefined || !isValid.value) {
        return
      }

      await changeHistory({
        type: HISTORY_MESSAGES.delete,
        range: range.value,
        viewerId: prefs.viewerId,
        expected: expected.value,
        field: field.value === 'entries' ? undefined : field.value,
      })
    } else {
      await changeHistory({
        type: HISTORY_MESSAGES.save,
        preferences: prefs,
        clear,
        expected: expected.value,
      })
    }

    if (
      mode.value === 'cleanup'
      && field.value === 'entries'
      && period.value === 'all'
      && shouldClearMarks.value
    ) {
      await clearReadRecords(prefs.viewerId)
    }

    mode.value = undefined
    await refresh()
  } catch {
    requestError.value = i18n.t('settings.saveFailed')
    await refresh()
  } finally {
    isBusy.value = false
  }
}

/**
 * Applies ordinary toggles immediately and previews shorter retention periods.
 */
function update(patch: Partial<BrowsingHistoryPreferences>) {
  const current = preferences.value

  if (!current) {
    return
  }

  if (patch.days && patch.days < current.days) {
    promptChange('retention', patch)
  } else {
    save({ ...current, ...patch })
  }
}

watch(viewerId, () => {
  mode.value = undefined
  count.value = 0
  requestError.value = ''
})
watch(
  [
    preferences,
    range,
    mode,
    isValid,
    // Keep the confirmed deletion scope stable. Closing the dialog recounts all visits.
    () => (mode.value ? undefined : countRevision.value),
  ],
  async ([prefs, scope, action, isValid], _, onCleanup) => {
    let isStale = false

    onCleanup(() => {
      isStale = true
    })
    expected.value = undefined

    if (!prefs || !isValid) {
      return
    }

    try {
      const result = await requestHistory(
        {
          type: HISTORY_MESSAGES.count,
          viewerId: prefs.viewerId,
          range: scope,
        },
        v.number(),
      )

      if (isStale) {
        return
      }

      if (action) {
        expected.value = result
      } else {
        count.value = result
      }
    } catch {
      if (!isStale) {
        requestError.value = i18n.t('archive.storage')
      }
    }
  },
  { immediate: true },
)
</script>

<template>
  <section class="text-sm">
    <div class="mb-5 flex flex-wrap items-center gap-2">
      <h2 class="text-xl font-semibold">{{ t('browsingHistory.title') }}</h2>
      <HistoryAccount
        v-model="viewerId"
        v-if="accounts.length"
        :accounts
      />
    </div>
    <p
      class="mb-2 flex gap-3 rounded-xl bg-secondary p-4 text-[13px] leading-relaxed text-muted-foreground"
    >
      <ShieldCheck class="size-5 shrink-0" />{{
        t('browsingHistory.privacyHelp')
      }}
    </p>
    <p
      v-if="hasError || requestError"
      role="alert"
      class="py-3 text-destructive"
    >
      {{ requestError || t('archive.storage') }}
    </p>
    <div
      v-if="isReady && (!account || !account.connected)"
      class="my-4 flex flex-wrap items-center gap-2 text-muted-foreground"
    >
      <p class="mr-auto">
        {{
          accounts.length && !account
            ? t('browsingHistory.account')
            : t('browsingHistory.unknown')
        }}
      </p>
      <Button
        as="a"
        href="https://x.com/home"
        target="_blank"
        rel="noreferrer"
        size="sm"
        >{{ t('common.openX') }}</Button
      ><IconButton
        @click="refresh"
        :label="t('browsingHistory.detectAccount')"
        icon="refresh"
      />
    </div>
    <template v-if="account && preferences">
      <Field orientation="horizontal"
        ><Label
          class="flex w-full items-center justify-between gap-4 border-b py-5 font-medium"
        >
          <span
            >{{ t('browsingHistory.record')
            }}<span
              class="mt-1 block text-xs/relaxed font-normal text-muted-foreground"
              >{{ t('browsingHistory.range') }}</span
            ></span
          >
          <Switch
            @update:model-value="
              promptChange($event ? 'enable' : 'disable', {
                enabled: $event,
                paused: false,
              })
            "
            :model-value="preferences.enabled"
            :disabled="isBusy || (!account.connected && !preferences.enabled)"
          /> </Label
      ></Field>
      <HistoryFields
        @change="update"
        :key="String(mode) + preferences.revision"
        :preferences
        :disabled="isBusy || !preferences.enabled"
      />
      <h3 class="mt-8 mb-4 flex items-center gap-2 text-base font-semibold">
        <HardDrive class="size-4" />{{ t('browsingHistory.local') }}
      </h3>
      <Card class="flex-row flex-wrap items-center gap-3 rounded-xl border p-4">
        <div class="mr-auto">
          <strong>{{ t('browsingHistory.count', [count]) }}</strong>
          <p class="mt-1 text-xs text-muted-foreground">
            @{{ preferences.handle }}
          </p>
        </div>
        <HintTooltip :text="t('browsingHistory.viewHint')"
          ><Button
            :href="`/browsing-history.html?viewer=${viewerId}`"
            as="a"
            target="_blank"
            rel="noreferrer"
            size="sm"
            ><UiIcon name="history" />{{ t('browsingHistory.view') }}</Button
          ></HintTooltip
        >
        <HintTooltip :text="t('browsingHistory.cleanupHint')"
          ><Button
            @click="promptChange('cleanup')"
            :disabled="!count || isBusy"
            variant="outline"
            size="sm"
            class="text-destructive"
            ><UiIcon name="trash" />{{
              t('browsingHistory.cleanupButton')
            }}</Button
          ></HintTooltip
        >
      </Card>
    </template>
    <Dialog v-model:open="isDialogOpen">
      <DialogContent
        v-if="draft"
        class="max-h-[90dvh] overflow-auto rounded-2xl text-sm"
      >
        <DialogTitle class="pr-6"
          >{{ dialogTitle }} · @{{ draft.handle }}</DialogTitle
        >
        <DialogDescription>{{
          t('browsingHistory.privacyHelp')
        }}</DialogDescription>
        <div v-if="mode === 'enable'">
          <p class="text-xs/relaxed text-muted-foreground">
            {{ t('browsingHistory.range') }}
          </p>
          <HistoryFields
            @change="draft = { ...draft, ...$event }"
            :preferences="draft"
          />
        </div>
        <div
          v-if="mode === 'cleanup'"
          class="grid gap-3"
        >
          <Select v-model="period">
            <SelectTrigger
              :aria-label="t('archive.dateRange')"
              class="h-10"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{{
                t('browsingHistory.allDates')
              }}</SelectItem>
              <SelectItem value="today">{{ t('archive.today') }}</SelectItem>
              <SelectItem value="custom">{{
                t('archive.dateRange')
              }}</SelectItem>
            </SelectContent></Select
          >
          <div
            v-if="period === 'custom'"
            class="flex flex-wrap gap-2"
          >
            <DateRangePicker
              @select="setDateRange"
              :from
              :to
            />
          </div>
          <Select v-model="field">
            <SelectTrigger
              :aria-label="t('browsingHistory.cleanup')"
              class="h-10"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="entries">{{
                t('browsingHistory.cleanup')
              }}</SelectItem>
              <SelectItem :value="HISTORY_FIELDS.excerpt">
                {{ t('browsingHistory.clearExcerpts') }}
              </SelectItem>
              <SelectItem :value="HISTORY_FIELDS.played">
                {{ t('browsingHistory.clearPlays') }}
              </SelectItem>
            </SelectContent></Select
          >
        </div>
        <Label
          v-if="mode === 'cleanup' && field === 'entries' && period === 'all'"
          class="flex items-center justify-between gap-2"
          >{{ t('reading.clearRead') }}<Switch v-model="shouldClearMarks"
        /></Label>
        <p v-if="mode === 'retention' || (mode === 'enable' && range.to)">
          {{ t('browsingHistory.days', [draft.days]) }} · {{ t('archive.to') }}
          {{ range.to }}
        </p>
        <p
          v-if="(mode !== 'enable' || range.to) && expected !== undefined"
          class="text-destructive"
        >
          {{
            field === 'entries'
              ? t('browsingHistory.confirm', [draft.handle, expected])
              : t('browsingHistory.count', [expected])
          }}
        </p>
        <p
          v-if="requestError"
          role="alert"
          class="text-destructive"
        >
          {{ requestError }}
        </p>
        <div class="flex flex-wrap justify-end gap-2">
          <Button
            @click="isDialogOpen = false"
            variant="outline"
            >{{ t('common.cancel') }}</Button
          >
          <Button
            @click="save(draft)"
            v-if="mode === 'disable'"
            :disabled="isBusy"
            >{{ t('browsingHistory.disable') }}</Button
          >
          <Button
            @click="save(draft, mode === 'disable')"
            :disabled="isBlocked"
            :variant="mode === 'enable' ? 'default' : 'destructive'"
            >{{ confirmLabel }}</Button
          >
        </div>
      </DialogContent>
    </Dialog>
  </section>
</template>
