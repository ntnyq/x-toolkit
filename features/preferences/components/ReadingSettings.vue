<script lang="ts" setup>
import { i18n } from '#i18n'
import { Card } from '~/components/ui/card'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { DUPLICATE_RULES, DUPLICATE_SCOPES } from '~/features/browsing'
import { READING_DISPLAY_OPTIONS } from '~/features/browsing/constants'
import { ReaderSettings } from '~/features/reader'
import { useReadingPreferences } from '../composables/useReadingPreferences'
import ActivityRecords from './ActivityRecords.vue'
import KeywordSettings from './KeywordSettings.vue'

/**
 * Live settings shared with every eligible X tab.
 */
const settings = useReadingPreferences()

/**
 * Read and update the shared reading preferences for this settings page.
 */
const { preferences, isReady, hasError, save } = settings

/**
 * Timeline surfaces offered independently of history recording.
 */
const SOURCES = [
  'home',
  'lists',
  'search',
  'profile',
  'bookmarks',
  'detail',
] as const
/**
 * Supported seconds selections in display order.
 */
const DURATION_OPTIONS_SECONDS = [1, 1.5, 3, 5] as const
/**
 * Supported days selections in display order.
 */
const PERIOD_OPTIONS_DAYS = [7, 30, 90] as const
/**
 * Independent toggles share the same validated preference store.
 */
const READING_FEATURES = [
  ['enabled', 'reading.enabled', 'reading.hint'],
  ['duplicates', 'duplicates.enabled', 'duplicates.hint'],
  ['replies', 'keywords.title', 'keywords.hint'],
  ['reader', 'reader.title', 'reader.hint'],
] as const
</script>

<template>
  <section class="grid min-w-0 gap-4">
    <h2 class="sr-only sm:not-sr-only sm:text-2xl sm:font-semibold">
      {{ i18n.t('reading.title') }}
    </h2>
    <p
      v-if="hasError"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
    <Card class="gap-0 divide-y px-4 py-0 text-sm shadow-none">
      <Label
        v-for="[key, title, hint] in READING_FEATURES"
        :key
        class="flex items-center justify-between gap-4 py-3.5"
      >
        <span class="grid gap-1"
          ><span class="font-medium">{{ i18n.t(title) }}</span
          ><span
            class="max-w-160 text-[13px] leading-relaxed text-muted-foreground"
            >{{ i18n.t(hint) }}</span
          ></span
        >
        <Switch
          @update:model-value="save(key, $event)"
          :aria-label="i18n.t(title)"
          :disabled="!isReady"
          :model-value="preferences[key]"
        /> </Label
    ></Card>
    <Card
      v-if="preferences.enabled"
      class="gap-0 px-4 py-0 text-sm shadow-none"
    >
      <fieldset class="grid min-w-0 gap-4 py-4">
        <legend class="pt-4 font-medium">
          {{ i18n.t('reading.enabled') }}
        </legend>
        <ToggleGroup
          @update:model-value="save('display', $event)"
          :model-value="preferences.display"
          :aria-label="i18n.t('reading.enabled')"
          variant="outline"
          wrap
        >
          <ToggleGroupItem
            v-for="mode in READING_DISPLAY_OPTIONS"
            :key="mode"
            :value="mode"
            >{{ i18n.t(`reading.${mode}`) }}</ToggleGroupItem
          >
        </ToggleGroup>
        <div class="flex flex-wrap items-center gap-2">
          {{ i18n.t('reading.dwell') }}
          <ToggleGroup
            @update:model-value="save('dwell', $event)"
            :model-value="preferences.dwell"
            :aria-label="i18n.t('reading.dwell')"
            variant="outline"
            wrap
          >
            <ToggleGroupItem
              v-for="seconds in DURATION_OPTIONS_SECONDS"
              :key="seconds"
              :value="seconds"
              >{{ seconds }} s</ToggleGroupItem
            >
          </ToggleGroup>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {{ i18n.t('reading.retention') }}
          <ToggleGroup
            @update:model-value="save('days', $event)"
            :model-value="preferences.days"
            :aria-label="i18n.t('reading.retention')"
            variant="outline"
            wrap
          >
            <ToggleGroupItem
              v-for="days in PERIOD_OPTIONS_DAYS"
              :key="days"
              :value="days"
              >{{ i18n.t('browsingHistory.days', [days]) }}</ToggleGroupItem
            >
          </ToggleGroup>
        </div>
        <div class="grid gap-4 sm:grid-cols-2">
          <Label
            v-for="source in SOURCES"
            :key="source"
            class="flex items-center justify-between gap-2"
            >{{ i18n.t(`reading.${source}`)
            }}<Switch
              @update:model-value="save(source, $event)"
              :disabled="!preferences.enabled"
              :model-value="preferences[source]"
          /></Label>
        </div>
      </fieldset>
    </Card>
    <Card
      v-if="preferences.duplicates"
      class="gap-0 px-4 py-0 text-sm shadow-none"
    >
      <fieldset class="grid min-w-0 gap-4 py-4">
        <legend class="pt-4 font-medium">
          {{ i18n.t('duplicates.enabled') }}
        </legend>
        <div class="grid gap-4 sm:grid-cols-2">
          <Label
            v-for="rule in DUPLICATE_RULES"
            :key="rule"
            class="flex items-center justify-between gap-2"
          >
            {{ i18n.t(`duplicates.${rule}`) }}
            <Switch
              @update:model-value="save(rule, $event)"
              :model-value="preferences[rule]"
              :disabled="!preferences.duplicates"
            />
          </Label>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {{ i18n.t('duplicates.scope') }}
          <ToggleGroup
            @update:model-value="save('scope', $event)"
            :model-value="preferences.scope"
            :aria-label="i18n.t('duplicates.scope')"
            variant="outline"
            wrap
          >
            <ToggleGroupItem
              v-for="scope in DUPLICATE_SCOPES"
              :key="scope"
              :value="scope"
              >{{ i18n.t(`duplicates.${scope}`) }}</ToggleGroupItem
            >
          </ToggleGroup>
        </div>
        <p class="text-muted-foreground">{{ i18n.t('duplicates.storage') }}</p>
      </fieldset>
    </Card>
    <KeywordSettings
      v-if="isReady"
      :settings
    />
    <ActivityRecords
      v-if="isReady"
      :days="preferences.days"
    />
    <Card
      v-if="preferences.reader"
      class="gap-4 p-4 text-sm shadow-none"
    >
      <h3 class="font-medium">{{ i18n.t('reader.title') }}</h3>
      <ReaderSettings :settings />
    </Card>
    <ActivityRecords
      v-if="isReady"
      positions
    />
  </section>
</template>
