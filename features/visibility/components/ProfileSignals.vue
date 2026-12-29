<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { VISIBILITY_MESSAGES } from '../constants/checks'
import { RECOVERY_PREFIX } from '../constants/report'
import { getSampleKey, SnapshotSchema } from '../utils/profile'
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
 * Only the source tab identifier travels in the fragment.
 */
const source = location.hash.slice(1)
/**
 * Key shared with the background expiry alarm.
 */
const key = RECOVERY_PREFIX + source

/**
 * Account flags displayed separately from sampled posts.
 */
const FIELDS = ['protected', 'sensitive', 'warning', 'graduated'] as const

/**
 * @param flag - Optional account flag.
 * @returns A localized tri-state value.
 */
function formatFlag(flag?: boolean) {
  return i18n.t(
    flag === undefined
      ? 'visibility.unknown'
      : flag
        ? 'visibility.yes'
        : 'visibility.no',
  )
}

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
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-semibold wrap-anywhere">
        {{ i18n.t('visibility.profile') }}
        <span
          v-if="snapshot"
          class="text-foreground"
          >@{{ snapshot.author }}</span
        >
      </h2>
      <Button
        @click="refresh"
        v-if="source"
        :disabled="isPending"
        variant="outline"
        size="sm"
        ><UiIcon name="refresh" />{{ i18n.t('visibility.refresh') }}</Button
      >
    </header>
    <template v-if="snapshot">
      <dl class="grid divide-y">
        <div
          v-for="field in FIELDS"
          :key="field"
          class="flex items-center justify-between gap-2 py-2"
        >
          <dt>{{ i18n.t(`visibility.${field}`) }}</dt>
          <dd class="font-medium shrink-0">
            {{ formatFlag(snapshot.signals[field]) }}
          </dd>
        </div>
      </dl>
      <h3 class="font-medium">
        {{ i18n.t('visibility.samples', [snapshot.signals.samples.length]) }}
      </h3>
      <div class="flex flex-wrap gap-x-6 gap-y-2">
        <span
          >{{ i18n.t('visibility.postSensitive') }} ·
          {{ summarize('sensitive') }}</span
        ><span>{{ i18n.t('visibility.age') }} · {{ summarize('age') }}</span>
      </div>
      <p class="text-muted-foreground">{{ i18n.t('visibility.note') }}</p>
    </template>
    <p
      v-else
      class="text-muted-foreground"
    >
      {{ i18n.t('visibility.empty') }}
    </p>
  </section>
  <VisibilityChecks
    @save="saveRecovery"
    v-if="snapshot"
    :key="`${snapshot.userId}:${snapshot.author}:${getSampleKey(snapshot.signals.samples)}`"
    :recovery
    :snapshot
  />
</template>
