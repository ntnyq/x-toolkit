<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '~/components/ui/collapsible'
import { Kbd } from '~/components/ui/kbd'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import UiIcon from '~/components/UiIcon.vue'
import { RESUME_OPTIONS } from '~/constants/display'
import { PLAYER_RATES } from '~/schemas/preference/player'
import { usePlayerPreferences } from '../composables/usePlayerPreferences'
import ActivityRecords from './ActivityRecords.vue'

/**
 * Independent settings follow changes made in other extension pages.
 */
const { preferences, isReady, hasError, save } = usePlayerPreferences()

/**
 * The master switch remains accessible when enhancements are disabled.
 */
const SWITCHES = [
  'enabled',
  'rememberVolume',
  'pauseOffscreen',
  'loopVideo',
  'showToolsButton',
  'keyboardShortcuts',
] as const
/**
 * Keyboard reference in display order.
 */
const SHORTCUTS = [
  ['Space', 'playPause'],
  ['← / →', 'seek'],
  ['↑ / ↓', 'adjust'],
  ['M', 'mute'],
  ['[ / ]', 'rate'],
  ['P', 'pip'],
  ['S', 'frame'],
  ['D', 'download'],
  ['Esc', 'close'],
] as const
</script>

<template>
  <section class="grid min-w-0 gap-4">
    <h2 class="text-xl sm:text-2xl font-semibold">
      {{ i18n.t('player.title') }}
    </h2>
    <p
      v-if="hasError"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t(isReady ? 'settings.saveFailed' : 'player.readFailed') }}
    </p>
    <Card class="gap-0 divide-y px-4 py-0 shadow-none">
      <template
        v-for="key in SWITCHES"
        :key
        ><Label
          :class="
            key === 'enabled'
              ? '-mx-4 rounded-t-xl bg-highlight px-4 text-highlight-foreground'
              : 'has-disabled:text-muted-foreground'
          "
          class="flex items-center justify-between gap-3 py-3.5 text-sm font-medium"
        >
          <span>{{ i18n.t(`player.${key}`) }}</span>
          <Switch
            @update:model-value="save(key, $event)"
            :model-value="preferences[key]"
            :disabled="!isReady || (key !== 'enabled' && !preferences.enabled)"
          />
        </Label>
        <p
          v-if="key === 'enabled' && isReady && !preferences.enabled"
          class="py-3 text-sm text-muted-foreground"
        >
          {{ i18n.t('player.enableHint') }}
        </p></template
      >
      <div class="grid gap-3 py-4 text-sm">
        <span>{{ i18n.t('player.defaultRate') }}</span>
        <ToggleGroup
          @update:model-value="save('defaultRate', $event)"
          :model-value="preferences.defaultRate"
          :aria-label="i18n.t('player.defaultRate')"
          :disabled="!isReady || !preferences.enabled"
          variant="outline"
          wrap
        >
          <ToggleGroupItem
            v-for="rate in PLAYER_RATES"
            :key="rate"
            :value="rate"
            >{{ rate }}×</ToggleGroupItem
          >
        </ToggleGroup>
      </div>
      <div class="grid gap-3 py-4 text-sm">
        <span>{{ i18n.t('reading.resume') }}</span>
        <ToggleGroup
          @update:model-value="save('resume', $event)"
          :model-value="preferences.resume"
          :aria-label="i18n.t('reading.resume')"
          :disabled="!isReady || !preferences.enabled"
          variant="outline"
          wrap
        >
          <ToggleGroupItem
            v-for="mode in RESUME_OPTIONS"
            :key="mode"
            :value="mode"
            >{{ i18n.t(`reading.${mode}`) }}</ToggleGroupItem
          >
        </ToggleGroup>
        <p class="text-[13px] text-muted-foreground">
          {{ i18n.t('reading.progressHint') }}
        </p>
      </div>
    </Card>
    <ActivityRecords progress />
    <Collapsible class="rounded-xl border bg-card text-card-foreground">
      <CollapsibleTrigger as-child>
        <Button
          variant="ghost"
          class="group h-auto w-full gap-3 rounded-xl px-4 py-3 text-left whitespace-normal"
        >
          <UiIcon
            name="keyboard"
            class="size-4 text-muted-foreground"
          />
          <span class="min-w-0 flex-1">{{
            i18n.t('player.shortcutReference')
          }}</span>
          <UiIcon
            name="chevronDown"
            class="size-4 text-muted-foreground motion-safe:transition-transform group-data-[state=open]:rotate-180"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent class="px-4 pb-4">
        <p class="border-t py-3 text-[13px] text-muted-foreground">
          {{ i18n.t('player.focus') }}
        </p>
        <dl
          class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5 text-sm"
        >
          <template
            v-for="[keys, label] in SHORTCUTS"
            :key="label"
          >
            <dt>
              <Kbd class="h-6 w-full border px-2 text-foreground">{{
                keys
              }}</Kbd>
            </dt>
            <dd class="wrap-anywhere">{{ i18n.t(`player.${label}`) }}</dd>
          </template>
        </dl>
      </CollapsibleContent>
    </Collapsible>
  </section>
</template>
