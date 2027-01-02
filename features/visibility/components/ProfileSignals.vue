<script lang="ts" setup>
import { User } from '@lucide/vue'
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import StatusBadge from '~/components/StatusBadge.vue'
import { Button } from '~/components/ui/button'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { VISIBILITY_MESSAGES } from '../constants/checks'
import { RECOVERY_PREFIX } from '../constants/report'
import { getSampleKey, SnapshotSchema } from '../utils/profile'
import { getProfileFlags } from '../utils/profileFlags'
import { createRecovery, mergeScanRows, readRecovery } from '../utils/recovery'
import { removeRecovery, updateRecovery } from '../utils/recoveryStorage'
import VisibilityChecks from './VisibilityChecks.vue'
import type { Snapshot } from '../types'
import type { Recovery } from '../utils/recovery'

/**
 * Current profile baseline, including a restored report when X is disconnected.
 */
const snapshot = shallowRef<Snapshot>()
/**
 * Avoid overlapping refreshes while the source tab responds.
 */
const isPending = shallowRef(false)

/**
 * Recovery is limited to a normal window with the original profile tab open.
 */
const recovery = shallowRef<Recovery>()

/**
 * Missing flags must stay neutral regardless of the field's polarity.
 */
const profileFlags = computed(() => getProfileFlags(snapshot.value?.signals))

/**
 * Only the source tab identifier travels in the fragment.
 */
const source = location.hash.slice(1)
/**
 * Key shared with the background expiry alarm.
 */
const key = RECOVERY_PREFIX + source

/**
 * Reject updates from a report opened for a different profile or sample.
 *
 * @param saved - Report read from extension storage.
 * @param report - Active report in this window.
 * @returns Whether both reports describe the same ordered baseline.
 */
function hasSameSample(saved: Recovery, report: Recovery) {
  const a = saved.snapshot
  const b = report.snapshot

  return (
    a.userId === b.userId
    && a.author === b.author
    && a.signals.protected === b.signals.protected
    && getSampleKey(a.signals.samples) === getSampleKey(b.signals.samples)
  )
}

/**
 * Keep unread background pages available to the next manual or local read.
 * Replacing the shallow ref avoids writing the storage event back as a UI edit.
 *
 * @param changes - Changed extension records.
 * @param area - Storage area reporting this change.
 */
const onRecoveryChanged: Parameters<
  typeof browser.storage.onChanged.addListener
>[0] = (changes, area) => {
  const report = recovery.value

  if (area !== 'local' || !report || !changes[key]) {
    return
  }

  const saved = readRecovery(changes[key].newValue, report.windowId)

  if (saved && hasSameSample(saved, report)) {
    recovery.value = saved
  }
}

/**
 * Update only the requested section so a stale report cannot erase unread replies. Browser storage failures
 * leave live checks usable.
 *
 * @param changes - Manual or one-click results for this baseline.
 * @param startedAt - Start of the scan, when saving local observations.
 */
async function saveRecovery(
  changes: Partial<Pick<Recovery, 'runs' | 'rows'>>,
  startedAt?: number,
) {
  if (!recovery.value) {
    return
  }

  const report = { ...recovery.value, ...changes, at: Date.now() }

  recovery.value = report

  try {
    await updateRecovery(report.windowId, {
      key,
      update(saved) {
        if (!saved || !Object.keys(changes).length) {
          return createRecovery(report)
        }

        if (!hasSameSample(saved, report)) {
          return
        }

        // Opening another manual tab can emit older copies of existing runs.
        const runs =
          changes.runs?.map(run => {
            const prior = saved.runs.find(
              item => item.tabId === run.tabId && item.target === run.target,
            )

            return run.kind === 'thread' && prior?.check
              ? { ...run, check: prior.check }
              : run
          }) ?? saved.runs

        const rows =
          changes.rows && startedAt !== undefined
            ? mergeScanRows(saved.rows ?? [], changes.rows, startedAt)
            : 'rows' in changes
              ? changes.rows
              : saved.rows

        return createRecovery({
          ...saved,
          rows,
          runs,
          at: Math.max(saved.at, report.at),
        })
      },
    })
  } catch {
    // Private windows and storage quota failures must not interrupt checks.
  }
}

/**
 * Prefer fresh profile data. Restore only on a disconnected tab or when
 * the same profile is still waiting for its timeline.
 */
async function refresh() {
  if (!/^\d+$/.test(source)) {
    return
  }

  isPending.value = true

  try {
    const id = Number(source)
    const [tab, current] = await Promise.all([
      browser.tabs.get(id),
      browser.windows.getCurrent(),
    ])
    const isAllowed = !tab.incognito && tab.windowId === current.id
    const saved = isAllowed
      ? readRecovery(
          await browser.storage.local
            .get(key)
            .then(data => data[key])
            .catch(() => undefined),
          tab.windowId,
        )
      : undefined
    const data = await browser.tabs
      .sendMessage(id, { type: VISIBILITY_MESSAGES.get })
      .catch(() => undefined)
    const live = v.safeParse(SnapshotSchema, data)
    const previous = saved?.snapshot
    const next = live.success
      ? live.output
      : data === undefined
        ? previous
        : undefined
    const same =
      previous
      && next
      && previous.userId === next.userId
      && previous.author === next.author
      && previous.signals.protected === next.signals.protected
    const restore =
      same && !next.signals.samples.length && previous.signals.samples.length

    snapshot.value = restore ? previous : next

    if (!snapshot.value || !isAllowed) {
      recovery.value = undefined

      if (isAllowed) {
        await removeRecovery(key)
      }

      return
    }

    if (
      same
      && (restore
        || getSampleKey(previous.signals.samples)
          === getSampleKey(next.signals.samples))
    ) {
      recovery.value = saved

      return
    }

    recovery.value = {
      windowId: tab.windowId,
      at: Date.now(),
      snapshot: snapshot.value,
      runs: [],
    }
    await saveRecovery({})
  } catch {
    snapshot.value = undefined
    recovery.value = undefined
  } finally {
    isPending.value = false
  }
}

/**
 * Count explicit positive flags and show coverage for incomplete fields.
 *
 * @param field - Per-post flag to summarize.
 * @returns Positive count and number of samples with a known value.
 */
function summarize(field: 'age' | 'sensitive') {
  const known =
    snapshot.value?.signals.samples.filter(item => item[field] !== undefined)
    ?? []

  return known.length
    ? i18n.t('visibility.coverage', [
        known.filter(item => item[field]).length,
        known.length,
      ])
    : i18n.t('visibility.unknown')
}

onUnmounted(() => {
  browser.storage.onChanged.removeListener(onRecoveryChanged)
})
onMounted(() => {
  browser.storage.onChanged.addListener(onRecoveryChanged)

  return refresh()
})
</script>

<template>
  <section
    class="rounded-xl border border-border p-4 space-y-3 bg-card text-card-foreground"
  >
    <header class="flex items-center justify-between gap-2">
      <h2
        class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-lg font-semibold wrap-anywhere"
      >
        <User
          class="size-5 shrink-0"
          aria-hidden="true"
        />
        <span>{{
          i18n.t(snapshot ? 'visibility.profile' : 'visibility.openProfile')
        }}</span>
        <span
          v-if="snapshot"
          class="text-base font-medium text-muted-foreground"
          >@{{ snapshot.author }}</span
        >
      </h2>
      <Button
        @click="refresh"
        v-if="source"
        :disabled="isPending"
        variant="outline"
        size="sm"
        class="max-sm:size-9 max-sm:px-0"
        ><UiIcon name="refresh" /><span class="max-sm:sr-only">{{
          i18n.t('visibility.refresh')
        }}</span></Button
      >
    </header>
    <template v-if="snapshot">
      <div class="grid gap-4 sm:grid-cols-2 sm:gap-5">
        <dl class="grid divide-y sm:border-e sm:pe-5">
          <div
            v-for="field in profileFlags"
            :key="field.key"
            class="flex items-center justify-between gap-2 py-2"
          >
            <dt>{{ i18n.t(`visibility.${field.key}`) }}</dt>
            <dd class="max-w-[55%] text-end">
              <StatusBadge :variant="field.variant">{{
                i18n.t(field.label)
              }}</StatusBadge>
            </dd>
          </div>
        </dl>
        <div class="rounded-lg bg-[light-dark(#f0f5fb,#111c2a)] p-4">
          <h3 class="text-muted-foreground">
            {{ i18n.t('visibility.samples') }}
          </h3>
          <p class="mt-1 mb-3 text-3xl font-semibold tabular-nums">
            {{
              i18n.t('visibility.sampleCount', [
                snapshot.signals.samples.length,
              ])
            }}
          </p>
          <dl class="space-y-2 border-t pt-2">
            <div class="flex justify-between gap-3">
              <dt class="shrink-0">{{ i18n.t('visibility.postSensitive') }}</dt>
              <dd class="text-end">{{ summarize('sensitive') }}</dd>
            </div>
            <div class="flex justify-between gap-3">
              <dt class="shrink-0">{{ i18n.t('visibility.age') }}</dt>
              <dd class="text-end">{{ summarize('age') }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <CollapsibleSection
        class="border-t pt-3"
        trigger-class="font-medium"
        content-class="pt-2 text-muted-foreground wrap-anywhere"
      >
        <template #title>{{ i18n.t('visibility.method') }}</template>
        {{ i18n.t('visibility.note') }}
      </CollapsibleSection>
    </template>
    <p
      v-else
      class="text-muted-foreground"
    >
      {{ i18n.t('visibility.empty') }}
    </p>
    <Button
      v-if="!snapshot"
      as="a"
      href="https://x.com"
      target="_blank"
      rel="noreferrer"
      >{{ i18n.t('common.openX') }}</Button
    >
  </section>
  <VisibilityChecks
    @save="saveRecovery"
    v-if="snapshot"
    :key="`${snapshot.userId}:${snapshot.author}:${getSampleKey(snapshot.signals.samples)}`"
    :recovery
    :snapshot
  />
</template>
