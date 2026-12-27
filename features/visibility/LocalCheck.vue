<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { activeLocale } from '~/utils/language'
import { getSearchNote } from './checks'
import { LOCAL_WINDOW_MS, LocalResponseSchema, summarizeLocal } from './local'
import { getParents } from './profile'
import ReplyDiagnostics from './ReplyDiagnostics.vue'
import type { SnapshotSchema } from './profile'

/**
 * Run all local checks against one profile baseline.
 */
const props = defineProps<{
  /**
   * Current profile and direct reply sample.
   */
  snapshot: v.InferOutput<typeof SnapshotSchema>
}>()

/**
 * Empty array means no eligible open X tabs supplied evidence.
 */
const results = shallowRef<ReturnType<typeof summarizeLocal>>()
/**
 * Avoid concurrent reads and duplicate messages.
 */
const pending = shallowRef(false)
/**
 * Distinguish unavailable browser operations from empty results.
 */
const failed = shallowRef(false)

/**
 * Query isolated content scripts in this window. Closed, discarded and
 * unrelated tabs are expected to have no receiver. No tab is opened or reloaded.
 */
async function scan() {
  if (pending.value) {
    return
  }

  pending.value = true
  failed.value = false
  results.value = undefined
  const { author, signals } = props.snapshot
  const parents = getParents(signals.samples)

  try {
    const tabs = await browser.tabs.query({ currentWindow: true })
    const rows = await Promise.all(
      tabs.map(async tab => {
        if (tab.id === undefined || tab.discarded) {
          return []
        }

        const tabId = tab.id

        try {
          const data = await browser.tabs.sendMessage(
            tabId,
            { type: 'read-local-visibility', author, parents },
            { frameId: 0 },
          )
          const parsed = v.parse(LocalResponseSchema, data)
          const now = Date.now()

          return parsed
            .filter(
              ({ at, check }) =>
                at <= now
                && now - at < LOCAL_WINDOW_MS
                && (check.kind === 'search'
                  ? check.target === author.toLowerCase()
                  : parents.includes(check.target)),
            )
            .map(entry => ({
              ...entry,
              tabId,
            }))
        } catch {
          return []
        }
      }),
    )

    results.value = summarizeLocal(rows.flat(), signals.samples)
  } catch {
    failed.value = true
  } finally {
    pending.value = false
  }
}

/**
 * @param flag - Exact username appearance when a suggestion response was observed.
 * @returns Positive, negative or insufficient evidence.
 */
function formatSuggestion(flag?: boolean) {
  return i18n.t(
    flag === undefined
      ? 'hybrid.insufficient'
      : flag
        ? 'checks.visible'
        : 'checks.missing',
  )
}
</script>

<template>
  <div class="space-y-3">
    <p class="text-muted-foreground">{{ i18n.t('hybrid.local') }}</p>
    <div class="flex flex-wrap items-center gap-2">
      <Button
        @click="scan"
        :disabled="pending"
        ><UiIcon name="search" />{{
          i18n.t(pending ? 'hybrid.busy' : 'hybrid.scan')
        }}</Button
      >
      <Button
        @click="results = undefined"
        v-if="results"
        variant="ghost"
        size="sm"
        >{{ i18n.t('checks.clear') }}</Button
      >
    </div>
    <p
      v-if="failed"
      role="alert"
    >
      {{ i18n.t('errors.actionFailed') }}
    </p>
    <p
      v-if="results && !results.length"
      role="status"
      class="rounded-lg bg-muted/50 p-3"
    >
      {{ i18n.t('hybrid.empty') }}
    </p>
    <article
      v-for="row in results"
      :key="row.key"
      class="rounded-lg bg-muted/50 p-4 space-y-3 wrap-anywhere"
    >
      <header class="flex flex-wrap items-center justify-between gap-2">
        <strong>{{
          row.viewer ? `@${row.viewer}` : i18n.t('checks.unknownViewer')
        }}</strong>
        <span class="text-muted-foreground">{{
          new Date(row.at).toLocaleTimeString(activeLocale)
        }}</span>
      </header>
      <dl class="grid gap-3 sm:grid-cols-2">
        <div>
          <dt class="text-muted-foreground">
            {{ i18n.t('checks.suggestion') }}
          </dt>
          <dd>{{ formatSuggestion(row.suggested) }}</dd>
        </div>
        <div>
          <dt class="text-muted-foreground">{{ i18n.t('hybrid.posts') }}</dt>
          <dd v-if="row.latest && row.total">
            {{ i18n.t('checks.hits', [row.hits, row.total]) }} ·
            {{
              i18n.t(getSearchNote(row.hits, row.total, row.latest.complete))
            }}
          </dd>
          <dd v-else>{{ i18n.t('hybrid.insufficient') }}</dd>
        </div>
        <div>
          <dt class="text-muted-foreground">{{ i18n.t('hybrid.direct') }}</dt>
          <dd>
            {{
              row.knownReplies
                ? i18n.t('checks.hits', [row.visibleReplies, row.knownReplies])
                : i18n.t('hybrid.insufficient')
            }}
          </dd>
        </div>
        <div>
          <dt class="text-muted-foreground">{{ i18n.t('hybrid.order') }}</dt>
          <dd>
            {{
              row.comparableReplies
                ? i18n.t('hybrid.compared', [row.comparableReplies])
                : i18n.t('hybrid.insufficient')
            }}
          </dd>
        </div>
      </dl>
      <div
        v-for="reply in row.replies"
        :key="reply.id"
        class="flex flex-wrap justify-between gap-1"
      >
        <a
          :href="`https://x.com/i/status/${reply.id}`"
          target="_blank"
          rel="noreferrer"
          class="underline"
          >{{ reply.id }}</a
        >
        <span v-if="reply.positions">
          {{
            i18n.t(reply.positions.label, [
              `#${reply.positions.relevant}`,
              `#${reply.positions.recent}`,
            ])
          }}
        </span>
        <span>{{ i18n.t(reply.status) }}</span>
        <ReplyDiagnostics :check="reply.check" />
      </div>
    </article>
  </div>
</template>
