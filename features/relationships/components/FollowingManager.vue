<script lang="ts" setup>
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import HintTooltip from '~/components/shared/HintTooltip.vue'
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
import { Card } from '~/components/ui/card'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { PREFERENCE_HASHES } from '~/features/preferences/constants/sections'
import { activeLocale } from '~/utils/language'
import { UNFOLLOW_OUTCOMES, UNFOLLOW_RESULTS } from '../constants/following'
import { FOLLOWING_WRITE_LOCK, UNFOLLOW_LIMIT } from '../constants/sync'
import {
  getFollowingSummary,
  readSnapshots,
  updateSnapshot,
} from '../utils/followingStore'
import { runFollowing } from '../utils/runFollowing'
import { canUnfollow, runUnfollow } from '../utils/runUnfollow'
import FollowingDirectory from './FollowingDirectory.vue'
import type {
  FollowingSnapshot,
  UnfollowOperation,
  UnfollowTarget,
} from '../types/following'

/**
 * Saved lists are replaced as a unit after each database transaction.
 */
const accounts = shallowRef<FollowingSnapshot[]>([])
/**
 * Selected local account, independent of the next X session.
 */
const selected = ref('')
/**
 * Single cancellable sync owned by this settings section.
 */
const run = shallowRef<AbortController>()
/**
 * Current native list progress, blank while identifying the account.
 */
const progress = ref('')
/**
 * Prevent overlapping writes from this page.
 */
const isBusy = ref(false)
/**
 * Translate the current error at render time when the language changes.
 */
const syncError = ref<
  'settings.saveFailed' | 'relationships.failed' | 'unfollow.refresh'
>()

/**
 * Selection frozen before opening the destructive confirmation.
 */
const reviewTargets = shallowRef<UnfollowTarget[]>([])
/**
 * Cancel future writes while waiting for any submitted result.
 */
const batch = shallowRef<AbortController>()
/**
 * Pause only between native submissions.
 */
const isPaused = ref(false)
/**
 * Retain the last batch summary while the same account is selected.
 */
const report = ref({
  viewerId: '',
  total: 0,
  success: 0,
  failed: 0,
  skipped: 0,
  stopped: false,
})
/**
 * Incremental display for large local histories.
 */
const historyLimit = ref(20)

/**
 * Prevent a second operation from this settings page during a run.
 */
const isDisabled = computed(() => isBusy.value || !!run.value || !!batch.value)

/**
 * Current account and its exceptions.
 */
const account = computed(() =>
  accounts.value.find(item => item.viewerId === selected.value),
)
/**
 * Keep the synced counts independent of allowlist edits and search terms.
 */
const summary = computed(() => getFollowingSummary(account.value))

/**
 * Avoid opening persistent storage in private windows.
 */
const isPrivate = browser.extension?.inIncognitoContext

/**
 * Open activity directly from the palette. Private windows only expose display preferences.
 */
const tab = ref(
  isPrivate
    ? 'display'
    : location.hash === PREFERENCE_HASHES.relationshipActivity
      ? 'activity'
      : 'list',
)

/**
 * Stable tab values also identify the localized labels.
 */
const RELATIONSHIP_TABS = ['list', 'display', 'activity'] as const

/**
 * Reload the committed view after a write or on first open.
 * @param change - Optional database operation.
 * @param id - Preferred viewer after refresh.
 */
async function refresh(change?: () => Promise<void>, id = selected.value) {
  isBusy.value = true
  syncError.value = undefined

  try {
    if (change) {
      await navigator.locks.request(FOLLOWING_WRITE_LOCK, change)
    }

    accounts.value = await readSnapshots()
    selected.value = accounts.value.some(item => item.viewerId === id)
      ? id
      : (accounts.value[0]?.viewerId ?? '')
  } catch {
    syncError.value = 'settings.saveFailed'
  } finally {
    isBusy.value = false
  }
}

/**
 * Only a completed, uncancelled run replaces the previous list.
 * @param expectedId - Restrict post-batch sync to the reviewed account.
 */
async function start(expectedId?: string) {
  const controller = new AbortController()

  run.value = controller
  progress.value = ''
  syncError.value = undefined

  try {
    const result = await runFollowing(controller.signal, (count, total) => {
      progress.value = `${count} / ${total}`
    })

    if (controller.signal.aborted) {
      return
    }

    if (expectedId && expectedId !== result.viewerId) {
      throw new Error('Viewer changed')
    }

    run.value = undefined
    await refresh(
      () => updateSnapshot(result.viewerId, result),
      result.viewerId,
    )
  } catch {
    if (!controller.signal.aborted) {
      syncError.value = 'relationships.failed'
    }
  } finally {
    run.value = undefined
  }
}

/**
 * Confirm removal of this account's snapshot and all its exceptions.
 */
function clearAccount() {
  const id = selected.value

  refresh(() => updateSnapshot(id, null))
}

/**
 * Commit one or more explicit exceptions to the selected viewer.
 * @param ids - Selected stable target IDs.
 * @param allow - Add when true, remove otherwise.
 */
function updateAllowed(ids: string[], allow: boolean) {
  const viewerId = selected.value

  refresh(() => updateSnapshot(viewerId, { ids, allow }))
}

/**
 * Resolve IDs against the active snapshot in the exact selection order.
 * @param ids - Checked rows or a single failed attempt.
 */
function review(ids: string[]) {
  const current = account.value

  if (
    !current
    || isDisabled.value
    || !ids.length
    || ids.length > UNFOLLOW_LIMIT
  ) {
    return
  }

  const members = new Map(summary.value.visible.map(item => [item.id, item]))
  const targets: UnfollowTarget[] = []

  for (const id of ids) {
    const member = members.get(id)

    if (!member || !canUnfollow(current, current, member)) {
      syncError.value = 'unfollow.refresh'

      return
    }

    targets.push({ id, handle: member.handle })
  }

  reviewTargets.value = targets
}

/**
 * Track each durable result and refresh only after a fully successful batch.
 */
async function confirmUnfollow() {
  const current = account.value
  const targets = reviewTargets.value

  if (!current || isDisabled.value || !targets.length) {
    return
  }

  reviewTargets.value = []
  const controller = new AbortController()

  batch.value = controller
  isPaused.value = false
  syncError.value = undefined
  report.value = {
    viewerId: current.viewerId,
    total: targets.length,
    success: 0,
    failed: 0,
    skipped: 0,
    stopped: false,
  }
  const counts = report.value

  try {
    await runUnfollow(
      current,
      targets,
      controller.signal,
      () => isPaused.value,
      (entry: UnfollowOperation) => {
        if (entry.outcome === UNFOLLOW_RESULTS.success) {
          counts.success++
        } else if (entry.outcome === UNFOLLOW_OUTCOMES.skipped) {
          counts.skipped++
        } else {
          counts.failed++
        }
      },
    )
  } catch {
    counts.stopped = true
  } finally {
    counts.stopped ||=
      controller.signal.aborted
      || counts.success + counts.skipped !== targets.length
    await refresh()
    batch.value = undefined

    if (!counts.stopped && counts.success && !controller.signal.aborted) {
      await start(current.viewerId)
    }
  }
}

onUnmounted(() => {
  batch.value?.abort()

  return run.value?.abort()
})

if (!isPrivate) {
  refresh()
}
</script>

<template>
  <Tabs
    v-model="tab"
    class="min-w-0 gap-4"
  >
    <TabsList
      v-if="!isPrivate"
      :aria-label="i18n.t('relationships.title')"
      class="border-b gap-3 sm:gap-6"
    >
      <TabsTrigger
        v-for="key in RELATIONSHIP_TABS"
        :key
        :value="key"
        class="text-sm whitespace-normal"
        >{{ i18n.t(`relationships.${key}`) }}</TabsTrigger
      >
    </TabsList>
    <div
      v-if="syncError"
      class="flex items-center gap-2 rounded-lg border p-3 text-sm"
    >
      <p
        role="alert"
        class="min-w-0 flex-1 wrap-anywhere text-destructive"
      >
        {{ i18n.t(syncError) }}
      </p>
      <Button
        @click="syncError = undefined"
        variant="ghost"
        size="sm"
        >{{ i18n.t('common.dismiss') }}</Button
      >
    </div>
    <div
      v-if="account && report.viewerId === account.viewerId"
      class="grid gap-2 rounded-lg bg-muted p-3 text-sm wrap-anywhere"
    >
      <p role="status">
        {{
          i18n.t('unfollow.progress', [
            String(report.success + report.failed + report.skipped),
            String(report.total),
            String(report.success),
            String(report.failed),
            String(report.skipped),
          ])
        }}
      </p>
      <p
        v-if="report.stopped"
        role="alert"
      >
        {{ i18n.t('unfollow.stopped') }}
      </p>
      <div
        v-if="batch"
        class="flex flex-wrap gap-2"
      >
        <Button
          @click="isPaused = !isPaused"
          size="sm"
          variant="outline"
          >{{ i18n.t(isPaused ? 'common.resume' : 'common.pause') }}</Button
        >
        <Button
          @click="batch.abort()"
          size="sm"
          variant="destructive"
          >{{ i18n.t('unfollow.stop') }}</Button
        >
      </div>
      <Button
        @click="report.viewerId = ''"
        v-else
        variant="ghost"
        size="sm"
        class="justify-self-end"
        >{{ i18n.t('common.dismiss') }}</Button
      >
    </div>
    <TabsContent value="display"><slot /></TabsContent>
    <Card
      v-if="!isPrivate"
      v-show="tab !== 'display' || run || batch"
      class="min-w-0 gap-3 p-3 sm:p-4 text-sm shadow-none"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div
          v-if="account"
          class="flex flex-wrap items-center gap-1 sm:gap-2 max-sm:flex-col max-sm:items-start"
        >
          <Button
            @click="selected = item.viewerId"
            v-for="item in accounts"
            :key="item.viewerId"
            :disabled="isDisabled"
            :variant="item === account ? 'secondary' : 'ghost'"
            size="sm"
            class="max-w-full"
            ><span class="truncate">@{{ item.handle }}</span></Button
          >
          <span class="text-xs text-muted-foreground">{{
            new Date(account.at).toLocaleString(activeLocale, {
              dateStyle: 'short',
              timeStyle: 'short',
            })
          }}</span>
        </div>
        <h3
          v-else
          class="font-semibold"
        >
          {{ i18n.t('relationships.manage') }}
        </h3>
        <Button
          @click="run.abort()"
          v-if="run"
          variant="outline"
          >{{ i18n.t('relationships.stop') }}</Button
        >
        <HintTooltip
          v-else
          :text="account ? i18n.t('relationships.syncHint') : undefined"
          ><Button
            @click="start()"
            :disabled="isDisabled"
            >{{ i18n.t('relationships.sync') }}</Button
          ></HintTooltip
        >
      </div>
      <p
        v-if="run"
        class="text-muted-foreground"
        role="status"
      >
        {{ progress }}
      </p>
      <p
        v-if="!account || run"
        class="text-muted-foreground"
      >
        {{ i18n.t('relationships.syncHint') }}
      </p>
      <template v-if="account">
        <AlertDialog
          @update:open="!$event && (reviewTargets = [])"
          :open="!!reviewTargets.length"
        >
          <AlertDialogContent class="max-h-[90dvh] overflow-y-auto">
            <AlertDialogTitle>{{ i18n.t('unfollow.action') }}</AlertDialogTitle>
            <AlertDialogDescription>{{
              i18n.t('unfollow.confirm', [
                account.handle,
                String(reviewTargets.length),
              ])
            }}</AlertDialogDescription>
            <ul>
              <li
                v-for="target in reviewTargets"
                :key="target.id"
                class="break-all"
              >
                @{{ target.handle }}
              </li>
            </ul>
            <AlertDialogFooter
              ><AlertDialogCancel>{{
                i18n.t('common.cancel')
              }}</AlertDialogCancel>
              <Button
                @click="confirmUnfollow"
                :disabled="isDisabled"
                variant="destructive"
                >{{ i18n.t('unfollow.submit') }}</Button
              ></AlertDialogFooter
            >
          </AlertDialogContent>
        </AlertDialog>
        <TabsContent
          value="activity"
          class="grid gap-3 data-[state=inactive]:hidden"
          force-mount
        >
          <CollapsibleSection v-if="account.operations?.length">
            <template #title>
              {{ i18n.t('unfollow.history') }} · {{ account.operations.length }}
            </template>
            <ul class="divide-y">
              <li
                v-for="item in account.operations.slice(0, historyLimit)"
                :key="item.token"
                class="flex flex-wrap items-center gap-2 py-2"
              >
                <time class="text-xs text-muted-foreground">{{
                  new Date(item.at).toLocaleString(activeLocale)
                }}</time>
                <span class="break-all">@{{ item.handle }}</span>
                <span>{{ i18n.t(`unfollow.${item.outcome}`) }}</span>
                <Button
                  @click="review([item.id])"
                  v-if="
                    (item.outcome === UNFOLLOW_RESULTS.failed
                      || item.outcome === UNFOLLOW_RESULTS.limited)
                    && canUnfollow(account, account, item)
                  "
                  :disabled="isDisabled"
                  size="xs"
                  variant="outline"
                  >{{ i18n.t('common.retry') }}</Button
                >
              </li>
            </ul>
            <Button
              @click="historyLimit += 20"
              v-if="account.operations.length > historyLimit"
              variant="outline"
              size="sm"
              >{{ i18n.t('relationships.more') }}</Button
            >
          </CollapsibleSection>
          <FollowingDirectory
            :key="account.viewerId"
            :account
            :summary
            :disabled="isDisabled"
            history
          />
        </TabsContent>
        <TabsContent
          value="list"
          class="data-[state=inactive]:hidden"
          force-mount
        >
          <FollowingDirectory
            @review="review"
            @update-allowed="updateAllowed"
            :key="account.viewerId"
            :account
            :summary
            :disabled="isDisabled"
          />
        </TabsContent>
        <AlertDialog
          ><AlertDialogTrigger as-child
            ><Button
              :disabled="isDisabled"
              class="justify-self-start self-start text-destructive"
              variant="ghost"
              size="sm"
              >{{ i18n.t('relationships.clear') }}</Button
            >
          </AlertDialogTrigger>
          <AlertDialogContent class="max-h-[90dvh] overflow-y-auto">
            <AlertDialogTitle
              >{{ i18n.t('relationships.clear') }} · @{{
                account.handle
              }}</AlertDialogTitle
            >
            <AlertDialogDescription>{{
              i18n.t('relationships.confirmClear')
            }}</AlertDialogDescription>
            <AlertDialogFooter
              ><AlertDialogCancel>{{
                i18n.t('common.cancel')
              }}</AlertDialogCancel
              ><AlertDialogAction @click="clearAccount">{{
                i18n.t('relationships.clear')
              }}</AlertDialogAction></AlertDialogFooter
            >
          </AlertDialogContent>
        </AlertDialog>
      </template>
    </Card></Tabs
  >
</template>
