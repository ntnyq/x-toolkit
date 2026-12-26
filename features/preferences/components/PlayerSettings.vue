<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Switch } from '~/components/ui/switch'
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
const switches = [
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
const shortcuts = [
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
/**
 * Supported mode selections in display order.
 */
const modeOptions = ['off', 'auto', 'ask'] as const
</script>

<template>
  <section class="grid gap-5">
    <h2 class="text-xl font-semibold">{{ i18n.t('player.title') }}</h2>
    <p
      v-if="hasError"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t(isReady ? 'settings.saveFailed' : 'player.readFailed') }}
    </p>
    <Card class="gap-0 divide-y px-5 py-0">
      <label
        v-for="key in switches"
        :key
        class="flex items-center justify-between gap-3 py-4 text-sm font-medium"
      >
        <span>{{ i18n.t(`player.${key}`) }}</span>
        <Switch
          @update:model-value="save(key, $event)"
          :model-value="preferences[key]"
          :disabled="!isReady || (key !== 'enabled' && !preferences.enabled)"
        />
      </label>
      <div class="grid gap-3 py-4 text-sm">
        <span>{{ i18n.t('player.defaultRate') }}</span>
        <div class="flex flex-wrap gap-1">
          <Button
            @click="save('defaultRate', rate)"
            v-for="rate in PLAYER_RATES"
            :key="rate"
            :disabled="!isReady || !preferences.enabled"
            :aria-pressed="rate === preferences.defaultRate"
            :variant="rate === preferences.defaultRate ? 'default' : 'outline'"
            size="sm"
            >{{ rate }}×</Button
          >
        </div>
      </div>
      <div class="grid gap-3 py-4 text-sm">
        <span>{{ i18n.t('reading.resume') }}</span>
        <div class="flex flex-wrap gap-2">
          <Button
            @click="save('resume', mode)"
            v-for="mode in modeOptions"
            :key="mode"
            :disabled="!isReady || !preferences.enabled"
            :variant="mode === preferences.resume ? 'default' : 'outline'"
            :aria-pressed="mode === preferences.resume"
            size="sm"
            >{{ i18n.t(`reading.${mode}`) }}</Button
          >
        </div>
        <p class="text-muted-foreground">
          {{ i18n.t('reading.progressHint') }}
        </p>
      </div>
    </Card>
    <ActivityRecords progress />
    <p class="text-sm text-muted-foreground">{{ i18n.t('player.focus') }}</p>
    <dl class="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-3 text-sm">
      <template
        v-for="[keys, label] in shortcuts"
        :key="label"
        ><dt>
          <kbd class="rounded-sm border bg-muted px-2 py-1">{{ keys }}</kbd>
        </dt>
        <dd>{{ i18n.t(`player.${label}`) }}</dd></template
      >
    </dl>
  </section>
</template>
