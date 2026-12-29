<script lang="ts" setup>
import { i18n } from '#i18n'
import { Card } from '~/components/ui/card'
import { Label } from '~/components/ui/label'
import { Switch } from '~/components/ui/switch'
import { useReadingPreferences } from '~/features/preferences/composables/useReadingPreferences'
import FollowingManager from './FollowingManager.vue'
import { BADGES } from './renderer'

/**
 * Share the validated reading preferences with open X tabs.
 */
const { preferences, isReady, hasError, save } = useReadingPreferences()
</script>

<template>
  <section class="grid min-w-0 gap-3">
    <h2 class="sr-only sm:not-sr-only sm:text-2xl sm:font-semibold">
      {{ i18n.t('relationships.title') }}
    </h2>
    <p
      v-if="hasError"
      role="alert"
      class="text-destructive"
    >
      {{ i18n.t('settings.saveFailed') }}
    </p>
    <FollowingManager>
      <Card class="gap-0 divide-y px-5 py-0 text-sm">
        <div class="grid gap-3 py-4">
          <Label class="flex items-center justify-between gap-3 font-medium"
            >{{ i18n.t('relationships.badges') }}
            <Switch
              @update:model-value="save('relationshipBadges', $event)"
              :model-value="preferences.relationshipBadges"
              :disabled="!isReady"
          /></Label>
          <p class="text-muted-foreground">
            {{ i18n.t('relationships.hint') }}
          </p>
          <ul class="flex flex-wrap gap-4">
            <li
              v-for="(badge, key) in BADGES"
              :key
              class="flex items-center gap-2"
            >
              <svg
                :style="{ background: badge.color }"
                viewBox="0 0 20 20"
                class="size-5 rounded-full p-0.5 text-white"
                aria-hidden="true"
              >
                <path
                  :d="badge.path"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              {{ i18n.t(`relationships.${key}`) }}
            </li>
          </ul>
        </div>
        <div class="grid gap-3 py-4">
          <Label class="flex items-center justify-between gap-3 font-medium"
            >{{ i18n.t('relationships.counts') }}
            <Switch
              @update:model-value="save('followerCounts', $event)"
              :model-value="preferences.followerCounts"
              :disabled="!isReady"
          /></Label>
          <p class="text-muted-foreground">
            {{ i18n.t('relationships.space') }}
          </p>
        </div>
        <div class="grid gap-3 py-4">
          <Label class="flex items-center justify-between gap-3 font-medium">
            {{ i18n.t('relationships.showFilter') }}
            <Switch
              @update:model-value="save('relationshipFilter', $event)"
              :model-value="preferences.relationshipFilter"
              :disabled="!isReady"
            />
          </Label>
          <p class="text-muted-foreground">
            {{ i18n.t('relationships.filterHint') }}
          </p>
        </div>
      </Card>
    </FollowingManager>
  </section>
</template>
