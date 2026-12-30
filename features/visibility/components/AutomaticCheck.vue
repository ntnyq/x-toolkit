<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import { browser } from '#imports'
import StatusBadge from '~/components/StatusBadge.vue'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { runBackgroundCheck } from '../client'
import { CHECK_REASONS, REPLY_SORT_ORDER } from '../constants/automatic'
import {
  DEFAULT_SAMPLE_LIMITS,
  MAX_REPLY_SAMPLES,
  MAX_RESULTS,
  SAMPLE_LIMITS_KEY,
} from '../constants/checks'
import { runAutomatic, SampleLimitsSchema } from '../utils/automatic'
import { getReplyResult, summarizeResults } from '../utils/results'
import ReplyDiagnostics from './ReplyDiagnostics.vue'
import VisibilityResult from './VisibilityResult.vue'
import type { AutomaticReport, ReplyResult, Snapshot } from '../types'

/**
 * Use the same validated baseline as the manual checks.
 */
const props = defineProps<{
  /**
   * Profile identity and previously captured posts.
   */
  snapshot?: Snapshot
  /**
   * Read fresh profile data when launched inside the floating panel.
   */
  getSnapshot?: () => Snapshot | null
}>()

/**
 * Keep empty numeric inputs editable until the user submits the form.
 */
const postCount = ref<number | string>(DEFAULT_SAMPLE_LIMITS.posts)
/**
 * The reply count applies to distinct parent conversations.
 */
const replyCount = ref<number | string>(DEFAULT_SAMPLE_LIMITS.replies)
/**
 * Avoid replacing a user edit when the previous settings arrive.
 */
const isReady = shallowRef(false)

/**
 * Abort any in-flight tab when leaving this profile.
 */
const controller = shallowRef<AbortController>()
/**
 * Active step and parent for progress announcements.
 */
const step = shallowRef('')
/**
 * Automatic samples stay in this page, separate from saved local observations.
 */
const report = shallowRef<AutomaticReport>()
/**
 * Source profile or background connection failure.
 */
const failure = shallowRef('')
/**
 * Match the viewer against the account captured at submission time.
 */
const checkedAuthor = shallowRef('')

/**
 * Use the complete automatic sample and preserve the source of each observed rank.
 */
const row = computed(() => {
  const result = report.value

  if (!result) {
    return
  }

  const replies = result.threads.flatMap(check =>
    result.replies
      .filter(item => item.parent === check.target)
      .map(({ id }) => {
        const orders = REPLY_SORT_ORDER.flatMap(sort => {
          const list = check[sort]

          if (!list?.ids.includes(id)) {
            return []
          }

          const source =
            list.previews?.find(item => item.id === id)?.source
            ?? 'unknownSource'

          return [{ sort, rank: list.ids.indexOf(id) + 1, source }]
        })

        return {
          ...getReplyResult(check, id),
          orders,
        } as const
      }),
  )

  return {
    ...summarizeResults(result.samples, result.search?.latest, replies),
    viewer: result.search?.viewer?.handle,
    suggested: result.search?.suggested,
  }
})

/**
 * @param status - Reply evidence across the two observed orders.
 * @returns A warning for missing replies or ordering differences, neutral for incomplete data.
 */
function getReplyVariant(status: ReplyResult['status']) {
  switch (status) {
    case 'checks.visible':
      return 'success'
    case 'checks.partial':
      return 'neutral'
    case 'checks.initial':
    case 'checks.foundLatest':
      return 'info'
    default:
      return 'warning'
  }
}

/**
 * @param reason - Cause recorded by an incomplete automatic step.
 * @returns Separate interrupted checks from sample gaps and collection limits.
 */
function getIssueVariant(reason: AutomaticReport['issues'][number]['reason']) {
  switch (reason) {
    case CHECK_REASONS.identity:
    case CHECK_REASONS.interrupted:
    case CHECK_REASONS.login:
    case CHECK_REASONS.timeout:
      return 'danger'
    case CHECK_REASONS.limited:
    case CHECK_REASONS.stalled:
    case CHECK_REASONS.noSort:
      return 'warning'
    default:
      return 'neutral'
  }
}

/**
 * Run once until cancelled or every available conversation has been checked.
 */
async function start() {
  const limits = v.safeParse(SampleLimitsSchema, {
    posts: Number(postCount.value),
    replies: Number(replyCount.value),
  })

  if (controller.value || !isReady.value || !limits.success) {
    return
  }

  const snapshot = props.getSnapshot?.() ?? props.snapshot

  if (!snapshot || snapshot.signals.protected) {
    failure.value = i18n.t(snapshot ? 'automatic.private' : 'visibility.empty')

    return
  }

  failure.value = ''
  checkedAuthor.value = snapshot.author.toLowerCase()
  const run = props.getSnapshot ? runBackgroundCheck : runAutomatic
  const task = new AbortController()

  controller.value = task
  browser.storage.local
    .set({ [SAMPLE_LIMITS_KEY]: limits.output })
    .catch(() => undefined)
  report.value = undefined

  try {
    const result = await run(
      snapshot,
      task.signal,
      (action, parent) => {
        step.value = [i18n.t(`automatic.${action}`), parent]
          .filter(Boolean)
          .join(' · ')
      },
      limits.output,
    )

    if (!task.signal.aborted) {
      report.value = result
    }
  } catch {
    if (!task.signal.aborted) {
      failure.value = i18n.t('errors.actionFailed')
    }
  } finally {
    controller.value = undefined
  }
}

/**
 * Close the owned background page immediately on navigation or cancellation.
 */
function cancel() {
  controller.value?.abort()
}

onMounted(async () => {
  window.addEventListener('pagehide', cancel)
  const saved = await browser.storage.local
    .get(SAMPLE_LIMITS_KEY)
    .catch(() => undefined)
  const limits = v.safeParse(SampleLimitsSchema, saved?.[SAMPLE_LIMITS_KEY])

  if (limits.success) {
    postCount.value = limits.output.posts
    replyCount.value = limits.output.replies
  }

  isReady.value = true
})
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', cancel)
  cancel()
})
</script>

<template>
  <div class="space-y-3 wrap-anywhere">
    <p class="text-muted-foreground">
      {{ i18n.t(getSnapshot ? 'automatic.backgroundHint' : 'automatic.hint') }}
    </p>
    <p
      v-if="failure"
      role="alert"
      class="text-destructive"
    >
      {{ failure }}
    </p>
    <form
      @submit.prevent="!getSnapshot && start()"
      class="flex flex-wrap items-end gap-3"
    >
      <div class="grid min-w-0 flex-[1_1_18rem] grid-cols-2 gap-3">
        <div class="space-y-2">
          <Label for="visibility-post-count">{{
            i18n.t('automatic.postCount', [MAX_RESULTS])
          }}</Label>
          <Input
            v-model="postCount"
            :max="MAX_RESULTS"
            :disabled="!isReady || !!controller"
            id="visibility-post-count"
            type="number"
            inputmode="numeric"
            min="1"
            step="1"
            required
          />
        </div>
        <div class="space-y-2">
          <Label for="visibility-reply-count">{{
            i18n.t('automatic.replyCount', [MAX_REPLY_SAMPLES])
          }}</Label>
          <Input
            v-model="replyCount"
            :max="MAX_REPLY_SAMPLES"
            :disabled="!isReady || !!controller"
            id="visibility-reply-count"
            type="number"
            inputmode="numeric"
            min="1"
            step="1"
            required
          />
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          @click="getSnapshot && $event.isTrusted && start()"
          :disabled="!isReady || !!controller"
          :type="getSnapshot ? 'button' : 'submit'"
          ><UiIcon name="search" />{{
            i18n.t(controller ? 'hybrid.busy' : 'automatic.start')
          }}</Button
        >
        <Button
          @click="cancel"
          v-if="controller"
          type="button"
          variant="outline"
          >{{ i18n.t('common.cancel') }}</Button
        >
        <Button
          @click="report = undefined"
          v-if="report"
          type="button"
          variant="outline"
          >{{ i18n.t('checks.clear') }}</Button
        >
        <span
          v-if="controller"
          role="status"
          ><StatusBadge variant="info">{{ step }}</StatusBadge></span
        >
      </div>
    </form>
    <VisibilityResult
      v-if="report && row"
      :row
      :issues-only="
        !report.search && !report.threads.length && !!report.issues.length
      "
      :missing-parent-reason="
        report.replies.length ? 'hybrid.noParents' : 'automatic.noReplies'
      "
    >
      <template #meta>
        <span class="text-muted-foreground">
          {{ i18n.t('automatic.start') }}
          <template v-if="row.viewer?.toLowerCase() === checkedAuthor">{{
            i18n.t('checks.self')
          }}</template>
        </span>
      </template>
      <template #search-note>
        <template v-if="row.latest">{{
          i18n.t('automatic.loaded', [row.latest.ids.length])
        }}</template>
      </template>
      <p
        v-if="report.samples.length || report.replies.length"
        class="border-t px-4 py-2 text-xs text-muted-foreground"
      >
        {{
          i18n.t('automatic.sampleCounts', [
            report.samples.length,
            report.limits.posts,
            report.replies.length,
            report.limits.replies,
          ])
        }}
        <span
          v-if="report.replies.length"
          class="block"
        >
          {{
            i18n.t('automatic.coverage', [
              row.knownReplies,
              report.replies.length,
              row.replies.filter(reply => reply.orders.length === 2).length,
            ])
          }}
        </span>
      </p>
      <ul
        v-if="report.issues.length"
        role="status"
        class="space-y-2 border-t bg-muted/40 p-3 last:rounded-b-xl sm:px-4"
      >
        <li
          v-for="(issue, index) in report.issues"
          :key="index"
          class="flex flex-wrap items-center gap-2"
        >
          <StatusBadge :variant="getIssueVariant(issue.reason)">{{
            i18n.t(`automatic.${issue.action}`)
          }}</StatusBadge>
          <a
            v-if="issue.parent"
            :href="`https://x.com/i/status/${issue.parent}`"
            target="_blank"
            rel="noreferrer"
            class="underline"
            >{{ issue.parent }}</a
          >
          <span class="text-muted-foreground">{{
            i18n.t(`automatic.${issue.reason}`)
          }}</span>
        </li>
      </ul>
      <section
        v-for="reply in row.replies"
        :key="reply.id"
        class="space-y-2 border-t p-3 sm:px-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <a
            :href="`https://x.com/i/status/${reply.id}`"
            target="_blank"
            rel="noreferrer"
            class="underline"
            >{{ reply.id }}</a
          >
          <StatusBadge :variant="getReplyVariant(reply.status)">{{
            i18n.t(reply.status)
          }}</StatusBadge>
        </div>
        <p
          v-if="reply.positions"
          class="tabular-nums"
        >
          {{
            i18n.t(reply.positions.label, [
              `#${reply.positions.relevant}`,
              `#${reply.positions.recent}`,
            ])
          }}
        </p>
        <dl
          v-if="reply.orders.length"
          class="grid gap-2 sm:grid-cols-2"
        >
          <div
            v-for="order in reply.orders"
            :key="order.sort"
            class="flex flex-wrap items-center gap-2"
          >
            <dt class="text-muted-foreground">
              {{ i18n.t(`diagnostics.${order.sort}`) }}
            </dt>
            <dd class="flex items-center gap-2">
              <strong
                v-if="!reply.positions"
                class="tabular-nums"
                >#{{ order.rank }}</strong
              >
              <StatusBadge
                :variant="order.source === 'unknownSource' ? 'neutral' : 'info'"
                >{{ i18n.t(`diagnostics.${order.source}`) }}</StatusBadge
              >
            </dd>
          </div>
        </dl>
        <ReplyDiagnostics :check="reply.check" />
      </section>
    </VisibilityResult>
  </div>
</template>
