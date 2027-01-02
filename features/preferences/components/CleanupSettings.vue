<script lang="ts" setup>
import { ChevronRight, WandSparkles } from '@lucide/vue'
import { computed, nextTick, shallowRef } from 'vue'
import { i18n } from '#i18n'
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
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import UiIcon from '~/components/UiIcon.vue'
import { AdStatistics } from '~/features/ad-stats'
import { useCleanupPreferences } from '../composables/useCleanupPreferences'
import {
  CLEANUP_GROUPS,
  CLEANUP_ICONS,
  RECOMMENDED_RULES,
} from '../constants/cleanup'
import { CLEANUP_FIELDS } from '../constants/cleanupFields'
import { PREFERENCE_HASHES } from '../constants/sections'
import CleanupPreview from './CleanupPreview.vue'
import type { CleanupGroup, CleanupRule } from '../types'

/**
 * Storage notifications also update the preview after edits in another tab.
 */
const {
  preferences,
  reviewUntil,
  isObserving,
  isPaused,
  isReady,
  hasError,
  save,
  saveRules,
} = useCleanupPreferences()

/**
 * A statistics link starts on promotions. Ordinary visits show the overview.
 */
const group = shallowRef<CleanupGroup | undefined>(
  location.hash === PREFERENCE_HASHES.cleanupStatistics
    ? CLEANUP_GROUPS.find(item => item.id === 'promotions')
    : undefined,
)

/**
 * Only count configured rules. Pausing leaves the selection intact.
 */
const selected = computed(() =>
  CLEANUP_FIELDS.filter(key => key !== 'enabled' && preferences.value[key]),
)

/**
 * Show the preset before the first action, then the user's actual configuration.
 */
const shouldSuggestRules = computed(
  () => !group.value && !selected.value.length && !isPaused.value,
)

/**
 * Keep the primary action available until all recommended rules are selected.
 */
const canApply = computed(() =>
  RECOMMENDED_RULES.some(key => !preferences.value[key]),
)

/**
 * Hiding the column preserves child selections until it is shown again.
 */
const isSidebarHidden = computed(
  () => group.value?.id === 'rightColumn' && preferences.value.sidebar,
)

/**
 * Avoid displaying inactive child switches behind a hidden sidebar.
 */
const editableRules = computed<readonly CleanupRule[]>(() =>
  isSidebarHidden.value ? ['sidebar'] : (group.value?.keys ?? []),
)

/**
 * The column switch alone already hides the whole category.
 */
const isGroupHidden = computed(
  () =>
    isSidebarHidden.value
    || (!!group.value
      && countSelected(group.value) === group.value.keys.length),
)

/**
 * Explain what editing or applying a preset will do in the current state.
 */
const hint = computed(() => {
  if (isPaused.value) {
    return 'cleanup.paused'
  }

  if (group.value) {
    return 'cleanup.editHint'
  }

  return canApply.value ? 'cleanup.presetHint' : 'cleanup.active'
})

/**
 * @param item - Category whose switches will be counted.
 * @returns Number of explicitly selected switches in this category.
 */
function countSelected(item: CleanupGroup) {
  return item.keys.filter(key => preferences.value[key]).length
}

/**
 * @param item - Open this editor or return to the overview.
 */
async function openGroup(item?: CleanupGroup) {
  const target = item ? 'cleanup-back' : `cleanup-${group.value?.id}`

  group.value = item
  await nextTick()
  document
    .querySelector<HTMLElement>(`#${target}`)
    ?.focus({ preventScroll: true })
  document
    .querySelector('#cleanup-heading')
    ?.scrollIntoView({ block: 'nearest' })
}

/**
 * A first manual selection activates cleanup. Preserve a deliberate pause.
 * @param keys - Current setting or all rules in its category.
 * @param hidden - Whether to hide the selected controls.
 */
function changeRules(keys: readonly CleanupRule[], hidden: boolean) {
  // A whole-column hide must not overwrite individual module choices.
  if (hidden && keys.includes('sidebar')) {
    keys = ['sidebar']
  }

  saveRules(keys, hidden, hidden && !selected.value.length && !isPaused.value)
}
</script>

<template>
  <section class="grid min-w-0 gap-4">
    <div
      id="cleanup-heading"
      class="flex flex-wrap items-center justify-between gap-3"
    >
      <div
        :class="{ 'max-sm:hidden': !group }"
        class="flex items-center gap-2"
      >
        <HintTooltip
          v-if="group"
          :text="i18n.t('cleanup.title')"
          ><Button
            @click="openGroup()"
            :aria-label="i18n.t('cleanup.title')"
            id="cleanup-back"
            variant="outline"
            size="icon-sm"
            ><UiIcon name="back" /></Button
        ></HintTooltip>
        <h2 class="text-xl sm:text-2xl font-semibold">
          {{ i18n.t(group ? `cleanup.${group.id}` : 'cleanup.title') }}
        </h2>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <!-- Reserve the pause button's space when the first or last rule changes. -->
        <HintTooltip
          v-if="group || selected.length || isPaused"
          :text="
            i18n.t(
              preferences.enabled ? 'cleanup.pauseHint' : 'cleanup.resumeHint',
            )
          "
          ><Button
            @click="save(['enabled', !preferences.enabled])"
            :class="{ invisible: !selected.length && !isPaused }"
            :disabled="!isReady"
            variant="outline"
            ><UiIcon :name="preferences.enabled ? 'pause' : 'play'" />{{
              i18n.t(preferences.enabled ? 'cleanup.pause' : 'cleanup.resume')
            }}</Button
          ></HintTooltip
        >
        <Button
          @click="saveRules(RECOMMENDED_RULES, true, true)"
          v-if="!group && canApply"
          :disabled="!isReady"
          ><WandSparkles aria-hidden="true" />{{
            i18n.t('cleanup.apply')
          }}</Button
        >
      </div>
    </div>
    <p
      class="rounded-lg bg-highlight px-4 py-3 text-sm/relaxed text-highlight-foreground"
      aria-live="polite"
    >
      {{ i18n.t(hint) }}
    </p>
    <p
      v-if="hasError"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t(isReady ? 'settings.saveFailed' : 'cleanup.readFailed') }}
    </p>
    <template v-if="group">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-semibold">{{ i18n.t('cleanup.items') }}</h3>
        <Button
          @click="changeRules(group.keys, !isGroupHidden)"
          :disabled="!isReady"
          size="sm"
          variant="ghost"
          >{{
            i18n.t(isGroupHidden ? 'cleanup.showAll' : 'cleanup.hideAll')
          }}</Button
        >
      </div>
      <Card class="gap-0 divide-y px-4 py-0 text-sm">
        <Label
          v-for="key in editableRules"
          :key
          class="flex items-center justify-between gap-3 py-3.5"
        >
          <component
            :is="CLEANUP_ICONS[key]"
            class="size-4.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <span class="grid min-w-0 flex-1 gap-1"
            >{{ i18n.t(`cleanup.${key}`) }}
            <span
              v-if="
                key === 'sidebar' || key === 'ads' || key === 'navCommunities'
              "
              class="text-xs text-muted-foreground"
              >{{ i18n.t(`cleanup.${key}Hint`) }}</span
            >
          </span>
          <Switch
            @update:model-value="changeRules([key], $event)"
            :aria-label="i18n.t(`cleanup.${key}`)"
            :disabled="!isReady"
            :model-value="preferences[key]"
          />
        </Label>
        <p
          v-if="isSidebarHidden"
          class="py-3 text-xs text-muted-foreground"
        >
          {{ i18n.t('cleanup.inherited') }}
        </p>
      </Card>
    </template>
    <template v-else>
      <h3 class="mt-1 font-semibold">{{ i18n.t('cleanup.customize') }}</h3>
      <Card
        class="grid grid-cols-1 gap-px bg-border overflow-hidden py-0 min-[940px]:grid-cols-2 shadow-none"
      >
        <Button
          @click="openGroup(item)"
          v-for="item in CLEANUP_GROUPS"
          :key="item.id"
          :id="`cleanup-${item.id}`"
          variant="ghost"
          class="h-auto min-h-12 w-full min-[940px]:last:odd:col-span-2 bg-card justify-start gap-3 rounded-none px-4 py-3 text-left whitespace-normal focus-visible:ring-inset"
        >
          <component
            :is="item.icon"
            class="size-4.5 text-muted-foreground"
            aria-hidden="true"
          />
          <span class="flex-1">{{ i18n.t(`cleanup.${item.id}`) }}</span>
          <span
            :class="
              countSelected(item) ? 'font-semibold' : 'text-muted-foreground'
            "
            class="text-xs tabular-nums"
            >{{
              item.id === 'rightColumn' && preferences.sidebar
                ? i18n.t('cleanup.whole')
                : `${countSelected(item)} / ${item.keys.length}`
            }}</span
          >
          <ChevronRight
            class="text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </Card>
    </template>
    <AdStatistics
      v-if="group?.id === 'promotions'"
      :review-until
      :observing="isObserving"
      :enabled="preferences.enabled && group.keys.some(key => preferences[key])"
    />
    <CleanupPreview
      :group="group?.id"
      :preferences
      :suggest="shouldSuggestRules"
    />
    <AlertDialog v-if="!group && (selected.length || isPaused)">
      <HintTooltip :text="i18n.t('cleanup.resetHint')">
        <AlertDialogTrigger as-child
          ><Button
            :disabled="!isReady"
            class="justify-self-end"
            variant="ghost"
            >{{ i18n.t('cleanup.reset') }}</Button
          ></AlertDialogTrigger
        >
      </HintTooltip>
      <AlertDialogContent
        ><AlertDialogTitle>{{ i18n.t('cleanup.reset') }}</AlertDialogTitle>
        <AlertDialogDescription>{{
          i18n.t('cleanup.confirm')
        }}</AlertDialogDescription>
        <AlertDialogFooter
          ><AlertDialogCancel>{{ i18n.t('common.cancel') }}</AlertDialogCancel
          ><AlertDialogAction @click="save()">{{
            i18n.t('cleanup.reset')
          }}</AlertDialogAction></AlertDialogFooter
        ></AlertDialogContent
      >
    </AlertDialog>
  </section>
</template>
