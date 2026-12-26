<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Switch } from '~/components/ui/switch'
import { duplicateRules, duplicateScopes } from '~/features/browsing/duplicates'
import ReaderSettings from '~/features/reader/ReaderSettings.vue'
import { useReadingPreferences } from '../composables/useReadingPreferences'
import ActivityRecords from './ActivityRecords.vue'
import KeywordSettings from './KeywordSettings.vue'

/**
 * Live settings shared with every eligible X tab.
 */
const settings = useReadingPreferences()

const { preferences, ready, failed, save } = settings

/**
 * Timeline surfaces offered independently of history recording.
 */
const sources = [
  'home',
  'lists',
  'search',
  'profile',
  'bookmarks',
  'detail',
] as const
/**
 * Supported mode selections in display order.
 */
const modeOptions = ['badge', 'dim', 'collapse'] as const
/**
 * Supported seconds selections in display order.
 */
const secondsOptions = [1, 1.5, 3, 5] as const
/**
 * Supported days selections in display order.
 */
const daysOptions = [7, 30, 90] as const
</script>

<template>
  <section class="grid gap-5">
    <h2 class="text-xl font-semibold">{{ i18n.t('reading.title') }}</h2>
    <p
      v-if="failed"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
    <Card class="gap-0 divide-y px-5 py-0 text-sm">
      <label class="flex items-center justify-between gap-3 py-4 font-medium"
        >{{ i18n.t('reading.enabled')
        }}<Switch
          @update:model-value="save('enabled', $event)"
          :model-value="preferences.enabled"
          :disabled="!ready"
      /></label>
      <p class="py-4 text-muted-foreground">{{ i18n.t('reading.hint') }}</p>
      <fieldset
        :disabled="!preferences.enabled"
        class="grid min-w-0 gap-4 py-4"
      >
        <div class="flex flex-wrap gap-2">
          <Button
            @click="save('display', mode)"
            v-for="mode in modeOptions"
            :key="mode"
            :variant="preferences.display === mode ? 'default' : 'outline'"
            :aria-pressed="preferences.display === mode"
            size="sm"
            >{{ i18n.t(`reading.${mode}`) }}</Button
          >
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {{ i18n.t('reading.dwell') }}
          <Button
            @click="save('dwell', seconds)"
            v-for="seconds in secondsOptions"
            :key="seconds"
            :variant="preferences.dwell === seconds ? 'default' : 'outline'"
            :aria-pressed="preferences.dwell === seconds"
            size="sm"
            >{{ seconds }} s</Button
          >
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {{ i18n.t('reading.retention') }}
          <Button
            @click="save('days', days)"
            v-for="days in daysOptions"
            :key="days"
            :variant="preferences.days === days ? 'default' : 'outline'"
            :aria-pressed="preferences.days === days"
            size="sm"
            >{{ i18n.t('browsingHistory.days', [days]) }}</Button
          >
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <label
            v-for="source in sources"
            :key="source"
            class="flex items-center justify-between gap-2"
            >{{ i18n.t(`reading.${source}`)
            }}<Switch
              @update:model-value="save(source, $event)"
              :disabled="!preferences.enabled"
              :model-value="preferences[source]"
          /></label>
        </div>
      </fieldset>
    </Card>
    <Card class="gap-0 divide-y px-5 py-0 text-sm">
      <label class="flex items-center justify-between gap-3 py-4 font-medium">
        {{ i18n.t('duplicates.enabled') }}
        <Switch
          @update:model-value="save('duplicates', $event)"
          :model-value="preferences.duplicates"
          :disabled="!ready"
        />
      </label>
      <p class="py-4 text-muted-foreground">{{ i18n.t('duplicates.hint') }}</p>
      <fieldset
        :disabled="!preferences.duplicates"
        class="grid min-w-0 gap-4 py-4"
      >
        <div class="grid gap-4 sm:grid-cols-2">
          <label
            v-for="rule in duplicateRules"
            :key="rule"
            class="flex items-center justify-between gap-2"
          >
            {{ i18n.t(`duplicates.${rule}`) }}
            <Switch
              @update:model-value="save(rule, $event)"
              :model-value="preferences[rule]"
              :disabled="!preferences.duplicates"
            />
          </label>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {{ i18n.t('duplicates.scope') }}
          <Button
            @click="save('scope', scope)"
            v-for="scope in duplicateScopes"
            :key="scope"
            :variant="preferences.scope === scope ? 'default' : 'outline'"
            :aria-pressed="preferences.scope === scope"
            size="sm"
            >{{ i18n.t(`duplicates.${scope}`) }}</Button
          >
        </div>
        <p class="text-muted-foreground">{{ i18n.t('duplicates.storage') }}</p>
      </fieldset>
    </Card>
    <KeywordSettings
      v-if="ready"
      :settings
    />
    <ActivityRecords
      v-if="ready"
      :days="preferences.days"
    />
    <Card class="gap-4 px-5 py-4 text-sm">
      <label class="flex items-center justify-between gap-3 font-medium"
        >{{ i18n.t('reader.title')
        }}<Switch
          @update:model-value="save('reader', $event)"
          :disabled="!ready"
          :model-value="preferences.reader"
      /></label>
      <p class="text-muted-foreground">{{ i18n.t('reader.hint') }}</p>
      <ReaderSettings
        v-if="preferences.reader"
        :settings
      />
      <ActivityRecords
        v-if="ready"
        positions
      />
    </Card>
  </section>
</template>
