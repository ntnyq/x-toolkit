<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import { activeLocale } from '~/utils/language'
import { LOCAL_WINDOW_MS, VISIBILITY_MESSAGES } from '../constants/checks'
import { getSearchNote } from '../utils/checks'
import { LocalResponseSchema, summarizeLocal } from '../utils/local'
import { getParents } from '../utils/profile'
import { restoreSorts } from '../utils/recovery'
import ReplyDiagnostics from './ReplyDiagnostics.vue'
import type { Snapshot } from '../types'
import type { Recovery } from '../utils/recovery'

/**
 * Run all local checks against one profile baseline.
 */
const props = defineProps<{
  /**
   * Current profile and direct reply sample.
   */
  snapshot: Snapshot
  /**
   * Validated observations restored for the current profile.
   */
  rows?: Recovery['rows']
}>()

/**
 * Keep clearing and replacement consistent with the recovery record.
 */
const emit = defineEmits<{
  save: [rows: Recovery['rows'], startedAt: number]
}>()

/**
 * Empty array means no eligible open X tabs supplied evidence.
 */
const results = shallowRef(
  props.rows
    ? summarizeLocal(props.rows, props.snapshot.signals.samples)
    : undefined,
)
/**
 * Avoid concurrent reads and duplicate messages.
 */
const isPending = shallowRef(false)
/**
 * Restored rows must remain distinct from a new successful tab scan.
 */
const isRestored = shallowRef(!!props.rows?.length)
/**
 * Distinguish unavailable browser operations from empty results.
 */
const hasFailed = shallowRef(false)

/**
 * Remove both the displayed results and the local recovery copy.
 */
function clearResults() {
  isRestored.value = false
  results.value = undefined
  emit('save', undefined, Date.now())
}

/**
 * Query isolated content scripts in this window. Closed, discarded and
 * unrelated tabs are expected to have no receiver. No tab is opened or reloaded.
 */
async function scan() {
  if (isPending.value) {
    return
  }

  isPending.value = true
  hasFailed.value = false
  const startedAt = Date.now()
  const { author, signals } = props.snapshot
  const parents = getParents(signals.samples)

  try {
    const tabs = await browser.tabs.query({ currentWindow: true })
    const disconnected = new Set<number>()
    const rows = await Promise.all(
      tabs.map(async tab => {
        if (tab.id === undefined || tab.discarded) {
          return []
        }

        const tabId = tab.id

        try {
          const data = await browser.tabs.sendMessage(
            tabId,
            { type: VISIBILITY_MESSAGES.readLocal, author, parents },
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
          disconnected.add(tabId)

          return []
        }
      }),
    )

    // A refreshed conversation may have loaded just one of the saved sorts.
    const now = Date.now()
    const saved =
      props.rows?.filter(({ at }) => at <= now && now - at < LOCAL_WINDOW_MS)
      ?? []
    const live = rows.flat()
    // An account switch replaces the content script's current viewer. Keep
    // the earlier identified viewer separate until the original expiry.
    const fallback = saved.filter(
      ({ tabId, check }) =>
        disconnected.has(tabId)
        || (check.kind === 'thread'
          && check.viewer
          && live.some(
            entry =>
              entry.tabId === tabId
              && entry.check.kind === 'thread'
              && entry.check.target === check.target
              && entry.check.viewer
              && entry.check.viewer.viewerId !== check.viewer?.viewerId,
          )),
    )

    isRestored.value = fallback.length > 0
    const observations = live.map(entry => {
      const previous = saved.find(
        row =>
          row.tabId === entry.tabId
          && row.check.target === entry.check.target
          && row.check.kind === entry.check.kind
          && row.check.viewer?.viewerId === entry.check.viewer?.viewerId,
      )

      const check = restoreSorts(entry.check, previous?.check)

      if (
        check.kind === 'thread'
        && entry.check.kind === 'thread'
        && (check.relevance !== entry.check.relevance
          || check.recency !== entry.check.recency)
      ) {
        isRestored.value = true
      }

      return {
        ...entry,
        check,
      }
    })

    observations.push(...fallback)
    observations.sort((a, b) => b.at - a.at)
    results.value = summarizeLocal(observations, signals.samples)
    emit('save', observations, startedAt)
  } catch {
    hasFailed.value = true
  } finally {
    isPending.value = false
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
        :disabled="isPending"
        ><UiIcon name="search" />{{
          i18n.t(isPending ? 'hybrid.busy' : 'hybrid.scan')
        }}</Button
      >
      <Button
        @click="clearResults"
        v-if="results"
        variant="ghost"
        size="sm"
        >{{ i18n.t('checks.clear') }}</Button
      >
    </div>
    <p
      v-if="isRestored"
      role="status"
      class="text-muted-foreground"
    >
      {{ i18n.t('visibility.restored') }}
    </p>
    <p
      v-if="hasFailed"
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
        <ReplyDiagnostics
          :check="reply.check"
          :viewers="reply.viewers"
        />
      </div>
    </article>
  </div>
</template>
