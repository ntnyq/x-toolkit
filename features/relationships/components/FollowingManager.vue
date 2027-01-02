<script lang="ts" setup>
import { Ellipsis, X } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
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
} from '~/components/ui/alert-dialog'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import {
  detachViewer,
  notifyListChanges,
} from '~/features/backup/utils/automation'
import { PREFERENCE_HASHES } from '~/features/preferences/constants/sections'
import { activeLocale } from '~/utils/language'
import { useFollowingJob } from '../composables/useFollowingJob'
import { useRelationshipPreferences } from '../composables/useRelationshipPreferences'
import { SYNC_STATES } from '../constants/job'
import { RELATIONSHIP_MESSAGES } from '../constants/messages'
import { FOLLOWING_WRITE_LOCK } from '../constants/sync'
import { DEFAULT_SYNC_PREFERENCES } from '../constants/syncPreferences'
import { DEFAULT_UNFOLLOW_PREFERENCES } from '../constants/unfollow'
import { getNextUnfollowIndex } from '../schemas/batch'
import { SyncPreferencesSchema } from '../schemas/syncPreferences'
import { UnfollowPreferencesSchema } from '../schemas/unfollow'
import {
  getFollowingSummary,
  readSnapshots,
  updateSnapshot,
} from '../services/followingStore'
import { canUnfollow } from '../services/runUnfollow'
import FollowingDirectory from './FollowingDirectory.vue'
import FollowingProgress from './FollowingProgress.vue'
import OperationSettings from './OperationSettings.vue'
import UnfollowHistory from './UnfollowHistory.vue'
import UnfollowProgress from './UnfollowProgress.vue'
import type {
  FollowingSnapshot,
  UnfollowOperation,
  UnfollowTarget,
} from '../types/following'
import type { Member } from '../utils/following'

/**
 * Use the same saved settings for selection, review and execution.
 */
const { preferences, isReady, isSaving, hasError, save } =
  useRelationshipPreferences({
    key: 'local:unfollowPreferences',
    defaults: DEFAULT_UNFOLLOW_PREFERENCES,
    schema: UnfollowPreferencesSchema,
  })

/**
 * Manual and post-batch scans share one saved sync policy.
 */
const {
  preferences: syncPreferences,
  isReady: isSyncReady,
  isSaving: isSyncSaving,
  hasError: hasSyncError,
  save: saveSync,
} = useRelationshipPreferences({
  key: 'local:followingSyncPreferences',
  defaults: DEFAULT_SYNC_PREFERENCES,
  schema: SyncPreferencesSchema,
})

/**
 * Settings observes the same session as the popup.
 */
const {
  job,
  run,
  stop,
  pauseSync,
  resumeSync,
  batch,
  report,
  batchProgress,
  controlBatch,
} = useFollowingJob()

/**
 * Keep the destructive confirmation separate from the account menu.
 */
const isClearDialogOpen = ref(false)

/**
 * Saved lists are replaced as a unit after each database transaction.
 */
const accounts = shallowRef<FollowingSnapshot[]>([])
/**
 * Selected local account, independent of the next X session.
 */
const selected = ref('')
/**
 * Prevent overlapping writes from this page.
 */
const isBusy = ref(false)
/**
 * Translate the current error at render time when the language changes.
 */
const syncError = ref<
  | 'followingSync.busy'
  | 'followingSync.closed'
  | 'followingSync.resumeFailed'
  | 'settings.saveFailed'
  | 'relationships.failed'
  | 'unfollow.refresh'
>()

/**
 * Selection frozen before opening the destructive confirmation.
 */
const selection = shallowRef<Member[]>([])
/**
 * Dismiss a summary without changing another open page.
 */
const dismissedId = ref('')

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
 * Wait for both policies before starting a retry without a second dialog.
 */
const retryDisabled = computed(
  () =>
    isDisabled.value
    || !isReady.value
    || isSaving.value
    || !isSyncReady.value
    || isSyncSaving.value
    || hasError.value
    || hasSyncError.value,
)

/**
 * Rehydrate display fields from the local list after reopening settings.
 */
const reviewTargets = computed(() => {
  const current = batch.value

  if (!current) {
    return selection.value
  }

  const members = new Map(
    accounts.value
      .find(item => item.viewerId === current.viewer.viewerId)
      ?.members.map(item => [item.id, item]),
  )

  return current.targets.map(target => {
    const member = members.get(target.id)

    return {
      ...target,
      name: member?.name,
      avatar: member?.avatar,
    }
  })
})
/**
 * There is no active profile during an interval or pause.
 */
const activeIndex = computed(() => {
  const current = batch.value

  return !current
    || current.countdown
    || current.isPaused
    || current.isCancelling
    ? -1
    : getNextUnfollowIndex(current)
})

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
const RELATIONSHIP_TABS = [
  'list',
  'display',
  'syncSettings',
  'unfollowSettings',
  'activity',
] as const

/**
 * Prefer persisted outcomes over transient execution state.
 * @param index - Position in the reviewed list.
 * @returns Localized card status.
 */
function getTargetStatus(index: number) {
  const outcome = batch.value?.outcomes[index]

  if (outcome && index !== activeIndex.value) {
    return i18n.t(`unfollow.${outcome}`)
  }

  return i18n.t(
    index === activeIndex.value ? 'unfollow.processing' : 'unfollow.waiting',
  )
}

/**
 * Exclude one profile from this confirmation only.
 * @param id - Reviewed target ID.
 */
function removeTarget(id: string) {
  selection.value = selection.value.filter(item => item.id !== id)
}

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
      await change()
    }

    accounts.value = await readSnapshots()
    id = batch.value?.viewer.viewerId ?? id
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
 * Activate only the current sync document and only on an explicit button press.
 */
async function viewSyncTab() {
  const stage = run.value?.stage

  if (!stage) {
    return
  }

  const current = await browser.tabs
    .sendMessage(stage.tabId, {
      type: RELATIONSHIP_MESSAGES.checkFollowing,
      path: stage.path,
    })
    .catch(() => false)

  if (
    current === true
    && stage.tabId === run.value?.stage?.tabId
    && stage.path === run.value?.stage.path
  ) {
    await browser.tabs
      .update(stage.tabId, { active: true })
      .catch(() => undefined)
  }
}

/**
 * Start a scan independently of the lifetime of this page.
 */
async function start() {
  syncError.value = undefined
  const accepted = await browser.runtime
    .sendMessage({
      type: RELATIONSHIP_MESSAGES.startSync,
      preferences: { ...syncPreferences.value },
    })
    .catch(() => false)

  if (accepted?.ok !== true) {
    syncError.value =
      accepted?.error === 'busy'
        ? 'followingSync.busy'
        : accepted?.error === 'storage'
          ? 'settings.saveFailed'
          : 'relationships.failed'
  }
}

/**
 * Confirm removal of this account's snapshot and all its exceptions.
 */
function clearAccount() {
  const id = selected.value

  refresh(async () => {
    // Revoke the sync scope before taking the following lock, in the same order as a restore.
    await detachViewer(id)
    await navigator.locks.request(FOLLOWING_WRITE_LOCK, () =>
      updateSnapshot(id, null),
    )
  })
}

/**
 * Commit one or more explicit exceptions to the selected viewer.
 * @param ids - Selected stable target IDs.
 * @param allow - Add when true, remove otherwise.
 */
function updateAllowed(ids: string[], allow: boolean) {
  const viewerId = selected.value

  refresh(async () => {
    await navigator.locks.request(FOLLOWING_WRITE_LOCK, () =>
      updateSnapshot(viewerId, { ids, allow }),
    )
    await notifyListChanges([viewerId])
  })
}

/**
 * Resolve IDs against the active snapshot in the exact selection order.
 * @param ids - Checked rows in the following list.
 */
function review(ids: string[]) {
  const current = account.value

  if (
    !current
    || isDisabled.value
    || !ids.length
    || !isReady.value
    || isSaving.value
    || ids.length > preferences.value.limit
  ) {
    return
  }

  const members = new Map(summary.value.visible.map(item => [item.id, item]))
  const targets: Member[] = []

  for (const id of ids) {
    const member = members.get(id)

    if (!member || !canUnfollow(current, current, member)) {
      syncError.value = 'unfollow.refresh'

      return
    }

    targets.push(member)
  }

  selection.value = targets
}

/**
 * Keep checked history rows independent of the following list selection.
 * @param items - Latest eligible attempts in history order.
 * @param scope - Explicit multi-batch selection, or one displayed batch if omitted.
 */
function retryUnfollow(items: UnfollowOperation[], scope?: 'all' | 'selected') {
  if (!retryDisabled.value && items.length) {
    return startUnfollow(
      items,
      items.map(item => item.token),
      scope,
    )
  }
}

/**
 * Send the reviewed selection or a history retry through the same background checks.
 * @param targets - Accounts explicitly requested by the user.
 * @param retryTokens - Attempt IDs in target order for a history retry.
 * @param scope - Whether to queue all eligible accounts or only checked attempts.
 */
async function startUnfollow(
  targets: UnfollowTarget[],
  retryTokens?: string[],
  scope?: 'all' | 'selected',
) {
  const current = account.value

  if (
    !current
    || isDisabled.value
    || !targets.length
    || (!scope && targets.length > preferences.value.limit)
  ) {
    return
  }

  isBusy.value = true
  syncError.value = undefined
  const accepted = await browser.runtime
    .sendMessage({
      type: RELATIONSHIP_MESSAGES.startBatch,
      ...(retryTokens ? { retryTokens } : {}),
      ...(scope === 'all' ? { retryAll: true } : {}),
      ...(scope === 'selected' ? { retrySelected: true } : {}),
      viewer: { viewerId: current.viewerId, handle: current.handle },
      at: current.at,
      targets: targets.map(({ id, handle }) => ({
        id,
        handle,
      })),
      preferences: { ...preferences.value },
      syncPreferences: { ...syncPreferences.value },
    })
    .catch(() => false)

  isBusy.value = false
  selection.value = []

  if (!accepted) {
    syncError.value = 'unfollow.refresh'
  }
}

watch(report, (current, previous) => {
  if (!current) {
    return
  }

  if (!current.isFinished && current.id !== previous?.id) {
    selection.value = []
    selected.value = current.viewer.viewerId
  } else if (current.isFinished && previous && !previous.isFinished) {
    refresh(undefined, current.viewer.viewerId)
  }
})

watch(job, (current, previous) => {
  if (
    current?.state === SYNC_STATES.completed
    && previous?.state === SYNC_STATES.running
  ) {
    refresh(undefined, current.viewer?.viewerId)
  } else if (current?.state === SYNC_STATES.closed) {
    syncError.value = 'followingSync.closed'
  } else if (current?.state === SYNC_STATES.failed) {
    syncError.value =
      current.elapsedMs === undefined
        ? 'relationships.failed'
        : 'followingSync.resumeFailed'
  } else if (current?.state === SYNC_STATES.running) {
    syncError.value = undefined
  }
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
      class="h-auto min-h-12 border-b gap-x-3 gap-y-0 max-sm:grid max-sm:grid-cols-6 sm:gap-x-5"
    >
      <TabsTrigger
        v-for="key in RELATIONSHIP_TABS"
        :key
        :value="key"
        class="min-h-11 py-2 text-sm whitespace-normal max-sm:text-xs max-sm:col-span-2 max-sm:nth-[n+4]:col-span-3"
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
      v-if="
        report?.isFinished
        && dismissedId !== report.id
        && report.viewer.viewerId === account?.viewerId
      "
      class="grid gap-2 rounded-lg bg-muted p-3 text-sm wrap-anywhere"
    >
      <p role="status">
        {{ batchProgress }}
      </p>
      <p
        v-if="report.stopped"
        role="alert"
      >
        {{ i18n.t('unfollow.stopped') }}
      </p>
      <Button
        @click="dismissedId = report.id"
        variant="ghost"
        size="sm"
        class="justify-self-end"
        >{{ i18n.t('common.dismiss') }}</Button
      >
    </div>
    <p
      v-if="hasError || hasSyncError"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
    <TabsContent
      v-if="!isPrivate"
      value="syncSettings"
    >
      <OperationSettings
        @save="saveSync"
        @reset="saveSync(DEFAULT_SYNC_PREFERENCES)"
        :preferences="syncPreferences"
        :disabled="!isSyncReady || isSyncSaving || !!run"
      />
    </TabsContent>
    <TabsContent
      v-if="!isPrivate"
      value="unfollowSettings"
    >
      <OperationSettings
        @save="save"
        @reset="save(DEFAULT_UNFOLLOW_PREFERENCES)"
        :preferences
        :disabled="!isReady || isSaving"
      />
    </TabsContent>
    <TabsContent value="display"><slot /></TabsContent>
    <Card
      v-if="!isPrivate"
      v-show="['list', 'activity'].includes(tab) || run || batch"
      class="min-w-0 gap-3 p-0 border-0 bg-transparent text-sm shadow-none"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div
          v-if="account"
          class="flex flex-wrap min-w-0 items-center gap-1 sm:gap-2 max-sm:flex-col max-sm:items-start"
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
          {{
            i18n.t(
              tab === 'activity'
                ? 'relationships.activity'
                : 'relationships.manage',
            )
          }}
        </h3>
        <div class="flex items-center gap-2">
          <HintTooltip
            v-if="!run"
            :text="account ? i18n.t('relationships.syncHint') : undefined"
            ><Button
              @click="start()"
              :disabled="isDisabled || !isSyncReady || isSyncSaving"
              >{{ i18n.t('relationships.sync') }}</Button
            ></HintTooltip
          >
          <DropdownMenu v-if="account">
            <DropdownMenuTrigger as-child
              ><Button
                :disabled="isDisabled"
                :aria-label="i18n.t('relationships.accountActions')"
                size="icon"
                variant="outline"
                ><Ellipsis /></Button
            ></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                @select="isClearDialogOpen = true"
                class="text-destructive focus:text-destructive"
                >{{ i18n.t('relationships.clear') }}</DropdownMenuItem
              >
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <FollowingProgress
        @pause="pauseSync"
        @resume="resumeSync"
        @view="viewSyncTab"
        @stop="stop"
        v-if="run"
        :job="run"
      />
      <div
        v-if="!account && !run"
        class="space-y-3"
      >
        <p
          class="rounded-lg bg-highlight px-4 py-3 leading-relaxed text-highlight-foreground"
        >
          {{
            i18n.t(
              tab === 'activity'
                ? 'relationships.activityHint'
                : 'relationships.syncHint',
            )
          }}
        </p>
        <Button
          as="a"
          href="https://x.com/home"
          target="_blank"
          rel="noreferrer"
          >{{ i18n.t('common.openX') }}</Button
        >
      </div>
      <template v-if="account">
        <AlertDialog
          @update:open="!$event && !batch && (selection = [])"
          :open="!!reviewTargets.length"
        >
          <AlertDialogContent
            class="flex flex-col max-h-[90dvh] p-4 sm:p-6 sm:max-w-2xl"
          >
            <AlertDialogTitle
              >{{ i18n.t('unfollow.action') }} ·
              {{ reviewTargets.length }}</AlertDialogTitle
            >
            <AlertDialogDescription>{{
              batch
                ? i18n.t('unfollow.background', [batch.viewer.handle])
                : i18n.t('unfollow.confirm', [
                    account.handle,
                    String(reviewTargets.length),
                  ])
            }}</AlertDialogDescription>
            <ul class="grid min-h-0 gap-2 overflow-y-auto sm:grid-cols-2">
              <li
                v-for="(target, index) in reviewTargets"
                :key="target.id"
                :class="{
                  'bg-muted': batch && index === activeIndex,
                }"
                class="flex min-w-0 items-center gap-3 rounded-lg border p-3 text-sm"
              >
                <span
                  class="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-muted font-semibold text-muted-foreground"
                  aria-hidden="true"
                >
                  {{ target.handle[0]?.toUpperCase() }}
                  <img
                    @error="($event.target as HTMLImageElement).hidden = true"
                    v-if="target.avatar"
                    :src="target.avatar"
                    alt=""
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    class="absolute inset-0 size-full object-cover"
                  />
                </span>
                <div class="min-w-0 flex-1">
                  <p
                    v-if="target.name"
                    :title="target.name"
                    class="truncate font-semibold"
                  >
                    {{ target.name }}
                  </p>
                  <p class="wrap-anywhere text-muted-foreground">
                    @{{ target.handle }}
                  </p>
                  <p
                    v-if="batch"
                    class="text-xs"
                  >
                    {{ getTargetStatus(index) }}
                  </p>
                </div>
                <Button
                  @click="removeTarget(target.id)"
                  v-if="!batch"
                  :aria-label="i18n.t('unfollow.remove', [target.handle])"
                  variant="ghost"
                  size="icon-sm"
                  class="shrink-0 text-muted-foreground"
                  ><X class="size-4"
                /></Button>
              </li>
            </ul>
            <UnfollowProgress
              @control="controlBatch"
              v-if="batch"
              :batch
              :summary="batchProgress"
            />
            <AlertDialogFooter v-else
              ><AlertDialogCancel>{{
                i18n.t('common.cancel')
              }}</AlertDialogCancel>
              <Button
                @click="startUnfollow(selection)"
                :disabled="isDisabled"
                variant="destructive"
                >{{ i18n.t('unfollow.submit') }} ·
                {{ reviewTargets.length }}</Button
              ></AlertDialogFooter
            >
          </AlertDialogContent>
        </AlertDialog>
        <TabsContent
          value="activity"
          class="grid gap-3 data-[state=inactive]:hidden"
          force-mount
        >
          <UnfollowHistory
            @retry="retryUnfollow"
            :key="account.viewerId"
            :account
            :limit="preferences.limit"
            :disabled="retryDisabled"
          />
          <FollowingDirectory
            :key="account.viewerId"
            :account
            :unfollow-limit="preferences.limit"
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
            :unfollow-limit="preferences.limit"
            :summary
            :disabled="isDisabled"
          />
        </TabsContent>
        <AlertDialog v-model:open="isClearDialogOpen">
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
