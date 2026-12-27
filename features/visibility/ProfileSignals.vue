<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { SnapshotSchema } from './profile'
import VisibilityChecks from './VisibilityChecks.vue'

/**
 * Keep captured flags in memory until the page closes or refreshes.
 */
const snapshot = shallowRef<v.InferOutput<typeof SnapshotSchema>>()
/**
 * Avoid overlapping refreshes while the source tab responds.
 */
const pending = shallowRef(false)

/**
 * Only the source tab identifier travels in the fragment.
 */
const source = location.hash.slice(1)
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
 * Discard stale observations if the source navigated away or closed.
 */
async function refresh() {
  if (!/^\d+$/.test(source)) {
    return
  }

  pending.value = true

  try {
    snapshot.value = v.parse(
      SnapshotSchema,
      await browser.tabs.sendMessage(Number(source), {
        type: 'get-visibility',
      }),
    )
  } catch {
    snapshot.value = undefined
  } finally {
    pending.value = false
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

onMounted(() => {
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
        :disabled="pending"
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
    v-if="snapshot"
    :key="`${snapshot.userId}:${snapshot.author}`"
    :snapshot
  />
</template>
