<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import JsonFilePicker from '~/components/shared/JsonFilePicker.vue'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Input } from '~/components/ui/input'
import { MAX_REPORT_BYTES } from '../constants/report'
import {
  compareReports,
  getLabelHint,
  getReportKey,
  readHistory,
  ReportSchema,
} from '../utils/report'
import type { Report } from '../utils/report'

/**
 * A file remains in memory until the user chooses to save its summary.
 */
const report = shallowRef<Report>()
/**
 * Filename for the current import only, never persisted with a summary.
 */
const fileName = shallowRef('')
/**
 * Explicit grouping key because the file has no verified account identity.
 */
const alias = shallowRef('')
/**
 * Saved summaries ordered by month across local aliases.
 */
const entries = shallowRef<ReturnType<typeof readHistory>>([])
/**
 * Identify an opened history entry independently from unsaved previews.
 */
const selected = shallowRef('')
/**
 * Display operation feedback next to the file picker.
 */
const status = shallowRef<
  | 'visibility.invalid'
  | 'visibility.failed'
  | 'visibility.saved'
  | 'visibility.deleted'
>()
/**
 * Block multiple concurrent file reads.
 */
const isPending = shallowRef(false)

/**
 * Match only earlier reports from the exact same local alias.
 */
const previous = computed(
  () =>
    entries.value.find(
      entry =>
        entry.alias === alias.value.trim()
        && entry.report.period.startDate.slice(0, 7)
          < (report.value?.period.startDate.slice(0, 7) ?? ''),
    )?.report,
)
/**
 * Combine labels by name and unit, preserving rows removed since the prior month.
 */
const rows = computed(() =>
  report.value ? compareReports(report.value, previous.value) : [],
)
/**
 * Use an explicit replacement action for a repeated month.
 */
const hasMatchingReport = computed(() =>
  entries.value.some(
    entry =>
      entry.alias === alias.value.trim()
      && entry.report.period.startDate.slice(0, 7)
        === report.value?.period.startDate.slice(0, 7),
  ),
)

/**
 * Keep preview available even when local persistence is disabled.
 */
function refresh() {
  try {
    entries.value = readHistory(localStorage)
  } catch {
    status.value = 'visibility.failed'
  }
}

/**
 * Validate a selected download locally and allow reselecting the same file.
 *
 * @param files - Selected monthly report.
 */
async function handleFile(files: File[]) {
  const [file] = files

  if (!file) {
    return
  }

  fileName.value = file.name
  isPending.value = true
  report.value = undefined
  alias.value = ''
  selected.value = ''
  status.value = undefined

  try {
    if (file.size > MAX_REPORT_BYTES) {
      throw new Error('Report exceeds 2 MiB')
    }

    report.value = v.parse(ReportSchema, JSON.parse(await file.text()))
  } catch {
    status.value = 'visibility.invalid'
  } finally {
    isPending.value = false
  }
}

/**
 * Save only the normalized summary, or remove the open history record.
 *
 * @param action - Explicit action chosen in the report toolbar.
 */
function updateHistory(action: 'save' | 'delete') {
  if (!report.value || !alias.value.trim()) {
    return
  }

  const entry = { alias: alias.value.trim(), report: report.value }
  const key = getReportKey(entry)

  try {
    if (action === 'delete') {
      if (selected.value !== key) {
        return
      }

      localStorage.removeItem(key)
      selected.value = ''
      fileName.value = ''
      report.value = undefined
      status.value = 'visibility.deleted'
    } else {
      localStorage.setItem(key, JSON.stringify(entry))
      selected.value = key
      status.value = 'visibility.saved'
    }

    refresh()
  } catch {
    status.value = 'visibility.failed'
  }
}

/**
 * Open a saved summary without copying data into the X tab.
 *
 * @param entry - Locally validated account and month.
 */
function openEntry(entry: ReturnType<typeof readHistory>[number]) {
  fileName.value = ''
  selected.value = getReportKey(entry)
  report.value = entry.report
  alias.value = entry.alias
  status.value = undefined
}

onMounted(() => {
  return refresh()
})
</script>

<template>
  <section class="rounded-xl border border-border p-5 space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="text-lg font-semibold">
        {{ i18n.t('visibility.importReport') }}
      </h2>
      <Button
        as="a"
        href="https://x.com/i/jf/under_the_hood"
        class="h-auto whitespace-normal text-center"
        target="_blank"
        rel="noreferrer"
        variant="outline"
        size="sm"
        >{{ i18n.t('visibility.downloadReport') }} <UiIcon name="external"
      /></Button>
    </header>
    <p class="rounded-lg bg-primary/5 px-4 py-3 leading-relaxed">
      {{ i18n.t('visibility.guide') }}
    </p>
    <JsonFilePicker
      @select="handleFile"
      :disabled="isPending"
      :file-name
      :label="i18n.t('visibility.report')"
    />
    <p
      v-if="status"
      :class="
        status === 'visibility.invalid' || status === 'visibility.failed'
          ? 'text-destructive'
          : 'text-foreground'
      "
      role="status"
    >
      {{ i18n.t(status) }}
    </p>
    <div
      v-if="entries.length"
      class="space-y-2"
    >
      <h3 class="font-medium">{{ i18n.t('visibility.history') }}</h3>
      <div class="flex flex-wrap gap-2">
        <Button
          @click="openEntry(entry)"
          v-for="entry in entries"
          :key="getReportKey(entry)"
          :disabled="isPending"
          :variant="selected === getReportKey(entry) ? 'default' : 'outline'"
          size="sm"
          class="max-w-full"
          ><span class="truncate">{{ entry.alias }}</span
          >{{ entry.report.period.startDate.slice(0, 7) }}</Button
        >
      </div>
    </div>
    <template v-if="report">
      <div class="border-t border-border pt-4 space-y-3">
        <div class="flex flex-wrap gap-2 items-center justify-between">
          <h3 class="text-base font-semibold">
            {{ report.period.startDate }} – {{ report.period.endDate }}
          </h3>
          <span>{{ i18n.t('visibility.total', [report.postCount]) }}</span>
        </div>
        <div
          v-if="!selected"
          class="flex flex-wrap gap-2"
        >
          <Input
            v-model="alias"
            :placeholder="i18n.t('visibility.alias')"
            :aria-label="i18n.t('visibility.alias')"
            maxlength="40"
            class="flex-1 min-w-32"
          />
          <Button
            @click="updateHistory('save')"
            :disabled="!alias.trim()"
            >{{
              i18n.t(
                hasMatchingReport ? 'visibility.replace' : 'visibility.save',
              )
            }}</Button
          >
        </div>
        <p
          v-if="previous"
          class="text-muted-foreground"
        >
          {{
            i18n.t('visibility.compare', [
              previous.period.startDate.slice(0, 7),
              previous.postCount,
            ])
          }}
        </p>
        <p v-if="!report.accountLabels.length && !report.postLabels.length">
          {{ i18n.t('visibility.clear') }}
        </p>
        <article
          v-for="row in rows"
          :key="row.id"
          class="rounded-lg bg-muted/50 p-4 space-y-2"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="font-semibold wrap-anywhere">{{ row.label }}</h4>
            <span class="font-medium text-foreground"
              >{{ i18n.t(`visibility.${row.kind}`, [row.count]) }}
              <span
                v-if="previous"
                class="text-muted-foreground"
                >({{ row.count > row.previous ? '+' : ''
                }}{{ row.count - row.previous }})</span
              ></span
            >
          </div>
          <p>{{ i18n.t(getLabelHint(row.label)) }}</p>
          <CollapsibleSection
            v-if="row.about || row.effect"
            class="text-muted-foreground wrap-anywhere"
          >
            <template #title>
              {{ i18n.t('visibility.details') }}
            </template>
            <p>{{ row.about }}</p>
            <p>{{ row.effect }}</p>
          </CollapsibleSection>
        </article>
        <AlertDialog v-if="selected">
          <AlertDialogTrigger as-child>
            <Button
              variant="outline"
              size="sm"
              class="text-destructive"
              ><UiIcon name="trash" />{{ i18n.t('visibility.remove') }}</Button
            >
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>{{
              i18n.t('visibility.confirm')
            }}</AlertDialogTitle>
            <AlertDialogDescription class="wrap-anywhere"
              >{{ alias }} ·
              {{ report.period.startDate.slice(0, 7) }}</AlertDialogDescription
            >
            <AlertDialogFooter>
              <AlertDialogCancel>{{
                i18n.t('common.cancel')
              }}</AlertDialogCancel>
              <AlertDialogAction @click="updateHistory('delete')">{{
                i18n.t('visibility.remove')
              }}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div></template
    >
  </section>
</template>
