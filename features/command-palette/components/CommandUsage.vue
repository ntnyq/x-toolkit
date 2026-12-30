<script lang="ts" setup>
import { ChartNoAxesColumn, ChevronDown, History, RotateCcw } from '@lucide/vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { useFrequency } from '../composables/useFrequency'
import { getCommandStats } from '../utils/frequency'
import { getToggleTitle } from '../utils/toggles'

/**
 * Retain access to existing data even when future recording is switched off.
 */
const {
  isEnabled,
  isRecentEnabled,
  isReady,
  isPrivate,
  recent,
  counts,
  hasFailed,
  save,
} = useFrequency()

/**
 * Ask before deleting either local dataset independently.
 */
const pending = shallowRef<'recent' | 'counts'>()
/**
 * Expand the usage table without changing the shortcut filters below it.
 */
const isExpanded = shallowRef(false)

/**
 * One row per command, excluding per-context duplicates.
 */
const stats = computed(() => getCommandStats(counts.value))
/**
 * All recorded activations of commands still in the registry.
 */
const total = computed(() =>
  stats.value.reduce((sum, item) => sum + item.count, 0),
)
/**
 * Scale each bar relative to the most frequently executed command.
 */
const maximum = computed(() => stats.value[0]?.count ?? 1)

/**
 * Clear only the confirmed dataset, leaving pins and shortcuts intact.
 */
async function clearUsage() {
  if (pending.value) {
    await save(
      pending.value === 'counts'
        ? { commandCounts: {} }
        : { recentCommands: [] },
    )
    pending.value = undefined
  }
}
</script>

<template>
  <Card
    v-if="!isPrivate"
    class="gap-4 p-5"
    data-command-usage
  >
    <div class="space-y-2">
      <Label class="flex items-center justify-between gap-4">
        <span class="flex items-center gap-2"
          ><History class="size-4" />{{ i18n.t('commandPalette.recent') }}</span
        >
        <Switch
          @update:model-value="save({ commandRecentEnabled: $event })"
          :model-value="isRecentEnabled"
          :disabled="!isReady"
          id="recent-commands"
        />
      </Label>
      <div class="flex flex-wrap items-center gap-2">
        <p class="min-w-40 flex-1 text-sm text-muted-foreground">
          {{ i18n.t('commandPalette.recentHint') }}
        </p>
        <Button
          @click="pending = 'recent'"
          v-if="recent.length"
          size="sm"
          variant="outline"
          class="h-7 text-xs"
          >{{ i18n.t('commandPalette.clearRecent') }}</Button
        >
      </div>
    </div>
    <div class="space-y-2 border-t pt-4">
      <Label class="flex items-center justify-between gap-4">
        <span class="flex items-center gap-2"
          ><ChartNoAxesColumn class="size-4" />{{
            i18n.t('commandPalette.frequency')
          }}</span
        >
        <Switch
          @update:model-value="save({ commandFrequency: $event })"
          :model-value="isEnabled"
          :disabled="!isReady"
          id="command-frequency"
        />
      </Label>
      <p class="text-sm text-muted-foreground">
        {{ i18n.t('commandPalette.frequencyHint') }}
      </p>
    </div>
    <div class="rounded-lg border">
      <Button
        @click="isExpanded = !isExpanded"
        :aria-expanded="isExpanded"
        aria-controls="command-counts"
        variant="ghost"
        class="h-auto w-full flex-wrap justify-start gap-2 px-3 py-2.5"
      >
        {{ i18n.t('commandPalette.stats') }}
        <span class="ml-auto text-xs text-muted-foreground tabular-nums">{{
          i18n.t('commandPalette.usageTotal', [total])
        }}</span>
        <ChevronDown :class="{ 'rotate-180': isExpanded }" />
      </Button>
      <div
        v-show="isExpanded"
        id="command-counts"
        class="border-t"
      >
        <div
          v-if="stats.length"
          class="max-h-60 space-y-3 overflow-y-auto overscroll-contain p-3"
        >
          <div
            v-for="item in stats"
            :key="item.id"
            :data-usage-id="item.id"
            class="grid grid-cols-[minmax(0,1fr)_minmax(20%,40%)_auto] items-center gap-3 text-sm"
          >
            <span
              >{{ getToggleTitle(item.id) ?? i18n.t(item.label)
              }}<span
                v-if="item.isSettings"
                class="ml-1 text-xs text-muted-foreground"
                >{{ i18n.t('common.settings') }}</span
              ></span
            >
            <div
              aria-hidden="true"
              class="h-1.5 rounded-full bg-muted"
            >
              <div
                :style="{ width: `${(item.count / maximum) * 100}%` }"
                class="h-full min-w-1 rounded-full bg-primary"
              />
            </div>
            <span class="min-w-6 text-right font-medium tabular-nums">{{
              item.count
            }}</span>
          </div>
        </div>
        <p
          v-else
          class="p-3 text-sm text-muted-foreground"
        >
          {{ i18n.t('commandPalette.noUsage') }}
        </p>
        <div
          v-if="Object.keys(counts).length"
          class="flex justify-end border-t p-2"
        >
          <Button
            @click="pending = 'counts'"
            size="sm"
            variant="ghost"
            class="h-7 text-xs"
            ><RotateCcw />{{ i18n.t('commandPalette.resetUsage') }}</Button
          >
        </div>
      </div>
    </div>
    <div
      v-if="pending"
      role="alert"
      class="flex flex-wrap items-center gap-2 text-sm"
    >
      <span class="mr-auto">{{
        i18n.t(
          pending === 'counts'
            ? 'commandPalette.confirmUsage'
            : 'commandPalette.confirmRecent',
        )
      }}</span>
      <Button
        @click="pending = undefined"
        variant="outline"
        size="sm"
        >{{ i18n.t('common.cancel') }}</Button
      >
      <Button
        @click="clearUsage"
        variant="destructive"
        size="sm"
        >{{
          i18n.t(
            pending === 'counts'
              ? 'commandPalette.resetUsage'
              : 'commandPalette.clearRecent',
          )
        }}</Button
      >
    </div>
    <p
      v-if="hasFailed"
      role="alert"
      class="text-sm text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
  </Card>
</template>
