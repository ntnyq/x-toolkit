<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { Button } from '~/components/ui/button'
import ApiCheck from './ApiCheck.vue'
import {
  CHECK_FRAGMENT,
  CheckSchema,
  compareChecks,
  getReplyPositions,
  getReplyStatus,
  getSearchNote,
} from './checks'
import LocalCheck from './LocalCheck.vue'
import { getParents, getSampleKey } from './profile'
import ReplyDiagnostics from './ReplyDiagnostics.vue'
import type { Check, Results } from './checks'
import type { SnapshotSchema } from './profile'

/**
 * Each row owns one explicitly opened tab. Keep independent viewer observations.
 */
interface Run {
  /**
   * Browser-assigned tab ID.
   */
  tabId: number
  /**
   * Lowercase handle for search, parent ID for a conversation.
   */
  target: string
  /**
   * Which X page to verify before displaying data.
   */
  kind: Check['kind']
  /**
   * Last valid evidence, retained after the X tab closes.
   */
  check?: Check
  /**
   * Whether the last read could reach the tab.
   */
  closed?: boolean
}

/**
 * Samples captured on the profile that launched this check.
 */
const props = defineProps<{
  /**
   * Target handle and its bounded post sample.
   */
  snapshot: v.InferOutput<typeof SnapshotSchema>
}>()

/**
 * A small in-memory history supports account switching without saving searches.
 */
const runs = ref<Run[]>([])
/**
 * Feedback if the browser rejects tab creation.
 */
const failed = shallowRef(false)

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
    const self = viewer?.toLowerCase() === props.snapshot.author.toLowerCase()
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
      run,
      check,
      label,
      suggestion:
        suggestion === undefined
          ? i18n.t('visibility.unknown')
          : i18n.t(suggestion ? 'checks.visible' : 'checks.missing'),
      self,
      hits,
      replies,
    }
  }),
)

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

  failed.value = false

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
    failed.value = true
  }
}

/**
 * Read already loaded observations when returning from X. No network requests.
 */
async function refreshChecks() {
  for (const run of runs.value) {
    try {
      const result = v.safeParse(
        CheckSchema,
        await browser.tabs.sendMessage(run.tabId, {
          type: 'read-visibility-check',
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

        run.check = result.output
      }
    } catch {
      run.closed = true
    }
  }
}

onMounted(() => {
  return window.addEventListener('focus', refreshChecks)
})
onUnmounted(() => {
  return window.removeEventListener('focus', refreshChecks)
})
</script>

<template>
  <section
    class="rounded-xl border border-border p-4 space-y-4 bg-card text-card-foreground"
  >
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-semibold">{{ i18n.t('checks.title') }}</h2>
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
      <LocalCheck
        :key="`LocalCheck-${sampleKey}`"
        :snapshot
      />
      <details class="space-y-3 border-t border-border pt-4">
        <summary class="cursor-pointer font-medium">
          {{ i18n.t('hybrid.manual') }}
        </summary>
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
          v-if="failed"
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
            <details v-if="check.latest && posts.length">
              <summary class="cursor-pointer">
                {{ i18n.t('checks.details') }}
              </summary>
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
            </details>
          </template>
          <ReplyDiagnostics
            v-if="check?.kind === 'thread'"
            :check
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
      </details>
      <ApiCheck
        :key="`ApiCheck-${sampleKey}`"
        :snapshot
      />
    </template>
  </section>
</template>
