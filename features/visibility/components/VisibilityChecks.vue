<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { CHECK_FRAGMENT, VISIBILITY_MESSAGES } from '../constants/checks'
import { REPLY_PREVIEWS } from '../constants/report'
import {
  CheckSchema,
  compareChecks,
  getReplyPositions,
  getReplyStatus,
  getSearchNote,
  getViewerComparison,
} from '../utils/checks'
import { LocalResponseSchema } from '../utils/local'
import { getParents, getSampleKey } from '../utils/profile'
import { restoreSorts } from '../utils/recovery'
import ApiCheck from './ApiCheck.vue'
import AutomaticCheck from './AutomaticCheck.vue'
import LocalCheck from './LocalCheck.vue'
import ReplyDiagnostics from './ReplyDiagnostics.vue'
import type { Snapshot } from '../types'
import type { ReplyPreview, Results } from '../utils/checks'
import type { Recovery } from '../utils/recovery'

/**
 * Samples captured on the profile that launched this check.
 */
const props = defineProps<{
  /**
   * Target handle and its bounded post sample.
   */
  snapshot: Snapshot
  /**
   * Restored local evidence for the same ordered profile sample.
   */
  recovery?: Recovery
}>()

/**
 * Notify the report when local checks change.
 */
const emit = defineEmits<{
  save: [changes: Partial<Pick<Recovery, 'runs' | 'rows'>>, startedAt?: number]
}>()

/**
 * Retain public text only for IDs still present in this report. Recovery
 * records carry section labels but intentionally omit authors and excerpts.
 */
const previews = shallowReactive(new Map<string, ReplyPreview>())

/**
 * Manual history retains the last successful read for disconnected tabs.
 */
const runs = ref<Recovery['runs']>(props.recovery?.runs ?? [])

/**
 * Feedback if the browser rejects tab creation.
 */
const hasFailed = shallowRef(false)

/**
 * Remount snapshot-based checks together, preserving independent manual tab observations.
 */
const sampleKey = computed(() => getSampleKey(props.snapshot.signals.samples))
/**
 * Distinct parent conversations with at least one sampled direct reply.
 */
const parents = computed(() => getParents(props.snapshot.signals.samples))
/**
 * Recent profile posts used as the common baseline for all search viewers.
 */
const posts = computed(() => props.snapshot.signals.samples.slice(0, 20))
/**
 * Search results and reply positions grouped by account and tab.
 */
const observations = computed(() =>
  runs.value.map((run, index) => {
    const check = run.check
    const viewer = check?.viewer?.handle
    const label = viewer ? `@${viewer}` : i18n.t('checks.unknownViewer')
    const isOwnProfile =
      viewer?.toLowerCase() === props.snapshot.author.toLowerCase()
    const hits =
      check?.kind === 'search'
        ? posts.value.filter(post => check.latest?.ids.includes(post.id))
        : []
    const suggestion = check?.kind === 'search' ? check.suggested : undefined
    const replies =
      check?.kind === 'thread'
        ? props.snapshot.signals.samples
            .filter(post => post.parent === check.target)
            .map(post => ({
              id: post.id,
              status: i18n.t(getReplyStatus(check, post.id)),
              positionLabel: getReplyPositions(check, post.id)?.label,
              relevance: formatPosition(check.relevance, post.id),
              recency: formatPosition(check.recency, post.id),
            }))
        : []

    let comparison = ''

    if (check?.viewer) {
      const ids =
        check.kind === 'search'
          ? posts.value.map(post => post.id)
          : replies.map(reply => reply.id)

      for (const older of runs.value.slice(index + 1)) {
        const previous = older.check

        if (!previous?.viewer) {
          continue
        }

        const count = compareChecks(check, previous, ids)

        if (count !== undefined) {
          comparison = i18n.t('checks.compare', [previous.viewer.handle, count])
          break
        }
      }
    }

    return {
      comparison,
      viewers:
        check
        && getViewerComparison(
          check,
          runs.value.slice(index + 1).map(item => item.check),
        ),
      run,
      check,
      label,
      suggestion:
        suggestion === undefined
          ? i18n.t('visibility.unknown')
          : i18n.t(suggestion ? 'checks.visible' : 'checks.missing'),
      self: isOwnProfile,
      hits,
      replies,
    }
  }),
)

/**
 * Forward the scan start time so the storage update can retain newer pages.
 *
 * @param rows - Observations returned by the scan, or undefined to clear.
 * @param startedAt - Local timestamp before the first tab lookup.
 */
function saveScan(rows: Recovery['rows'], startedAt: number) {
  emit('save', { rows }, startedAt)
}

/**
 * Show positions only among loaded direct replies.
 *
 * @param results - One sort of the parent conversation.
 * @param id - Reply ID from the profile.
 * @returns One-based position, confirmed absence or incomplete state.
 */
function formatPosition(results: Results | undefined, id: string) {
  const index = results?.ids.indexOf(id) ?? -1

  if (index >= 0) {
    return `#${index + 1}`
  }

  return i18n.t(results?.complete ? 'checks.missing' : 'checks.partial')
}

/**
 * Open a standard X page using only validated profile fields.
 *
 * @param parent - Parent ID for a reply check, omitted for Latest search.
 */
async function openCheck(parent?: string) {
  const handle = props.snapshot.author.toLowerCase()
  const path = parent
    ? `i/status/${parent}`
    : `search?q=from%3A${handle}&f=live`

  hasFailed.value = false

  try {
    const tab = await browser.tabs.create({
      url: `https://x.com/${path}${CHECK_FRAGMENT}`,
    })

    if (tab.id === undefined) {
      throw new Error('Missing check tab')
    }

    runs.value.unshift({
      tabId: tab.id,
      kind: parent ? 'thread' : 'search',
      target: parent ?? handle,
    })
    runs.value = runs.value.slice(0, 12)
  } catch {
    hasFailed.value = true
  }
}

/**
 * Read already loaded observations when returning from X. No network requests.
 */
async function refreshChecks() {
  for (const run of runs.value) {
    // A full X navigation can drop the opt-in fragment or leave only one
    // sort in the new document. Keep the original tab's saved viewer.
    const saved = props.recovery?.runs.find(
      item =>
        item.tabId === run.tabId
        && item.kind === run.kind
        && item.target === run.target,
    )?.check

    if (
      saved?.kind === 'thread'
      && (!run.check?.viewer
        || run.check.viewer.viewerId === saved.viewer?.viewerId)
    ) {
      run.check = saved
    }

    try {
      const result = v.safeParse(
        CheckSchema,
        await browser.tabs.sendMessage(run.tabId, {
          type: VISIBILITY_MESSAGES.readCheck,
        }),
      )

      run.closed = false

      if (
        result.success
        && result.output.target === run.target
        && result.output.kind === run.kind
      ) {
        // Preserve the earlier account's snapshot across an X account switch.
        if (
          run.check?.viewer
          && run.check.viewer.viewerId !== result.output.viewer?.viewerId
        ) {
          run.closed = true
          continue
        }

        run.check = restoreSorts(result.output, run.check)
      }
    } catch {
      run.closed = true
    }
  }
}

watch(
  () => props.recovery?.rows,
  async (rows, previous, onCleanup) => {
    const retained = new Set<string>()

    for (const { check } of rows ?? []) {
      if (check.kind === 'thread') {
        for (const result of [check.relevance, check.recency]) {
          for (const id of result?.ids ?? []) {
            retained.add(id)
          }
        }
      }
    }

    for (const id of previews.keys()) {
      if (!retained.has(id)) {
        previews.delete(id)
      }
    }

    const row = rows?.[0]

    if (
      !row
      || row.check.kind !== 'thread'
      || !row.check.viewer
      || (row.at === previous?.[0]?.at && row.tabId === previous[0].tabId)
    ) {
      return
    }

    // Read the live page before navigation replaces its in-memory observation.
    const { target, viewer } = row.check
    let isCancelled = false

    onCleanup(() => {
      isCancelled = true
    })

    try {
      const data = await browser.tabs.sendMessage(
        row.tabId,
        {
          type: VISIBILITY_MESSAGES.readLocal,
          author: props.snapshot.author,
          parents: [target],
        },
        { frameId: 0 },
      )

      if (isCancelled) {
        return
      }

      for (const { check } of v.parse(LocalResponseSchema, data)) {
        if (
          check.kind !== 'thread'
          || check.target !== target
          || check.viewer?.viewerId !== viewer.viewerId
        ) {
          continue
        }

        for (const result of [check.relevance, check.recency]) {
          for (const item of result?.previews ?? []) {
            if (retained.has(item.id) && (item.author || item.excerpt)) {
              previews.set(item.id, item)
            }
          }
        }
      }
    } catch {
      // Closed and disconnected tabs still have searchable IDs.
    }
  },
  { immediate: true },
)

watch(
  runs,
  () => {
    return emit('save', { runs: runs.value })
  },
  { deep: true },
)

onMounted(() => {
  return window.addEventListener('focus', refreshChecks)
})
onUnmounted(() => {
  return window.removeEventListener('focus', refreshChecks)
})

provide(REPLY_PREVIEWS, previews)
</script>

<template>
  <section class="space-y-4 pt-2 wrap-anywhere">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-xl font-semibold">{{ i18n.t('checks.title') }}</h2>
      <Button
        @click="refreshChecks"
        v-if="runs.length"
        variant="outline"
        size="sm"
        ><UiIcon name="refresh" />{{ i18n.t('checks.read') }}</Button
      >
    </header>
    <p
      v-if="snapshot.signals.protected"
      class="text-muted-foreground"
    >
      {{ i18n.t('checks.private') }}
    </p>
    <template v-else>
      <AutomaticCheck :snapshot />
      <LocalCheck
        @save="saveScan"
        :key="`LocalCheck-${sampleKey}`"
        :rows="recovery?.rows"
        :snapshot
      />
      <CollapsibleSection
        class="space-y-3 border-t border-border pt-4"
        trigger-class="font-medium"
        content-class="space-y-3"
      >
        <template #title>
          {{ i18n.t('hybrid.manual') }}
        </template>
        <div class="space-y-2">
          <h3 class="font-medium">{{ i18n.t('checks.search') }}</h3>
          <p class="text-muted-foreground">
            {{ i18n.t('checks.searchGuide', [snapshot.author]) }}
          </p>
          <Button
            @click="openCheck()"
            size="sm"
            ><UiIcon name="search" />{{ i18n.t('checks.openSearch') }}</Button
          >
        </div>
        <div class="space-y-2">
          <h3 class="font-medium">{{ i18n.t('checks.reply') }}</h3>
          <p class="text-muted-foreground">
            {{
              i18n.t(parents.length ? 'checks.replyGuide' : 'checks.noReplies')
            }}
          </p>
          <div class="flex flex-wrap gap-2">
            <Button
              @click="openCheck(parent)"
              v-for="(parent, index) in parents"
              :key="parent"
              :title="parent"
              variant="outline"
              size="sm"
              >{{ i18n.t('checks.thread', [index + 1])
              }}<UiIcon name="external"
            /></Button>
          </div>
        </div>
        <p class="text-muted-foreground">{{ i18n.t('checks.switch') }}</p>
        <p
          v-if="hasFailed"
          role="alert"
        >
          {{ i18n.t('errors.actionFailed') }}
        </p>
        <article
          v-for="{
            run,
            check,
            label,
            self,
            hits,
            replies,
            suggestion,
            comparison,
            viewers,
          } in observations"
          :key="run.tabId"
          class="rounded-lg bg-muted/50 p-4 space-y-2 wrap-anywhere"
        >
          <div class="flex flex-wrap justify-between items-center gap-2">
            <h3 class="font-semibold">
              {{
                run.kind === 'search'
                  ? i18n.t('checks.search')
                  : i18n.t('checks.thread', [parents.indexOf(run.target) + 1])
              }}
            </h3>
            <span class="text-foreground"
              >{{ label }} {{ self ? i18n.t('checks.self') : '' }}</span
            >
          </div>
          <p
            v-if="run.closed"
            class="text-muted-foreground"
          >
            {{ i18n.t('checks.closed') }}
          </p>
          <p
            v-if="comparison"
            class="font-medium"
          >
            {{ comparison }}
          </p>
          <p v-if="!check">{{ i18n.t('checks.wait') }}</p>
          <template v-else-if="check.kind === 'search'">
            <p>
              {{ i18n.t('checks.suggestion') }} ·
              {{ suggestion }}
            </p>
            <p v-if="check.latest && posts.length">
              {{ i18n.t('checks.hits', [hits.length, posts.length]) }} ·
              {{
                i18n.t(
                  getSearchNote(
                    hits.length,
                    posts.length,
                    check.latest.complete,
                  ),
                )
              }}
            </p>
            <p v-else>{{ i18n.t('checks.noSearch') }}</p>
            <CollapsibleSection v-if="check.latest && posts.length">
              <template #title>
                {{ i18n.t('checks.details') }}
              </template>
              <div
                v-for="post in posts"
                :key="post.id"
                class="flex flex-wrap justify-between gap-1 py-1"
              >
                <a
                  :href="`https://x.com/i/status/${post.id}`"
                  target="_blank"
                  rel="noreferrer"
                  class="underline"
                  >{{ post.id }}</a
                >{{
                  i18n.t(
                    hits.includes(post) ? 'checks.visible' : 'checks.missing',
                  )
                }}
              </div>
            </CollapsibleSection>
          </template>
          <ReplyDiagnostics
            v-if="check?.kind === 'thread'"
            :check
            :viewers
          />
          <div
            v-for="item in replies"
            :key="item.id"
            class="space-y-1"
          >
            <a
              :href="`https://x.com/i/status/${item.id}`"
              target="_blank"
              rel="noreferrer"
              class="underline"
              >{{ item.id }}</a
            >
            <p>
              {{
                i18n.t(item.positionLabel ?? 'checks.position', [
                  item.relevance,
                  item.recency,
                ])
              }}
            </p>
            <p>{{ item.status }}</p>
          </div>
        </article>
        <Button
          @click="runs = []"
          v-if="runs.length"
          variant="outline"
          size="sm"
          >{{ i18n.t('checks.clear') }}</Button
        >
      </CollapsibleSection>
      <ApiCheck
        :key="`ApiCheck-${sampleKey}`"
        :snapshot
      />
    </template>
  </section>
</template>
