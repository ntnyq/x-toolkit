<script lang="ts" setup>
import { CircleEllipsis, House, Settings } from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import mountain from '~/assets/images/mountain.svg'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { CLEANUP_FIELDS } from '../composables/useCleanupPreferences'
import {
  cleanupIcons,
  MORE_MENU_ITEMS,
  NAVIGATION_LINKS,
  recommendedRules,
} from '../constants/cleanup'
import CleanupFeedPreview from './CleanupFeedPreview.vue'
import CleanupSidebarPreview from './CleanupSidebarPreview.vue'
import type { CleanupField } from '../composables/useCleanupPreferences'
import type { CleanupGroup, CleanupRule } from '../constants/cleanup'

/**
 * A local illustration avoids loading any account information into settings.
 */
interface Props {
  /**
   * Active category determines which part of X is illustrated.
   */
  group?: CleanupGroup['id']
  /**
   * Current selections, including those saved while paused.
   */
  preferences: Record<CleanupField, boolean>
  /**
   * Preview the preset on an unconfigured overview.
   */
  suggest: boolean
}

/**
 * Comparison is local to this component and never writes preferences.
 */
const props = defineProps<Props>()

/**
 * Show the configured result again after any edit or category change.
 */
const view = shallowRef('after')

/**
 * Wider post details replace the sidebar when inspecting individual controls.
 */
const overview = computed(() => !props.group || props.group === 'rightColumn')

/**
 * Leave the More trigger in view below the popup in the shorter menu preview.
 */
const previewLinks = computed(() =>
  props.group === 'moreMenu' ? NAVIGATION_LINKS.slice(0, 4) : NAVIGATION_LINKS,
)

/**
 * Resolve the comparison once for all scenes, including the first-run preset.
 */
const visible = computed(() => {
  const items = new Set<CleanupRule>()

  for (const key of CLEANUP_FIELDS) {
    if (key === 'enabled') {
      continue
    }

    const hidden = props.suggest
      ? recommendedRules.includes(key)
      : props.preferences[key]

    if (view.value === 'before' || !hidden) {
      items.add(key)
    }
  }

  return items
})

/**
 * Reserve the full scene height for each editor, independent of the active rules.
 * Longer translations and promoted cards scroll within the preview.
 */
const previewHeights: Record<CleanupGroup['id'], string> = {
  actions: 'h-74',
  badges: 'h-68',
  moreMenu: 'h-67',
  navigation: 'h-122 max-sm:h-128',
  profile: 'h-88',
  rightColumn: 'h-110',
  spaces: 'h-72',
  timeline: 'h-110',
  promotions: 'h-110',
}

watch(
  () => [props.group, props.preferences],
  () => {
    view.value = 'after'
  },
)
</script>

<template>
  <figure class="min-w-0 overflow-hidden rounded-xl border bg-muted/50">
    <figcaption
      class="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs font-medium text-muted-foreground"
    >
      {{ i18n.t('cleanup.preview') }}
      <ToggleGroup
        v-model="view"
        :aria-label="i18n.t('cleanup.preview')"
        class="bg-control p-0.5"
      >
        <ToggleGroupItem
          value="before"
          class="px-3"
          >{{ i18n.t('cleanup.before') }}</ToggleGroupItem
        >
        <ToggleGroupItem
          value="after"
          class="px-3"
          >{{
            i18n.t(suggest ? 'cleanup.recommended' : 'cleanup.after')
          }}</ToggleGroupItem
        >
      </ToggleGroup>
    </figcaption>
    <div
      aria-hidden="true"
      class="relative mx-3 flex justify-center overflow-hidden rounded-t-lg border border-b-0 bg-background text-[11px]/4 sm:mx-6"
    >
      <div
        :key="group ?? view"
        :class="group ? previewHeights[group] : 'h-120'"
        class="@container flex w-full min-w-0 justify-center overflow-y-auto"
      >
        <div
          v-if="group === 'navigation' || group === 'moreMenu'"
          class="relative flex w-full min-w-0 justify-center"
        >
          <div
            class="flex w-10 shrink-0 flex-col px-1 py-2 text-xs/5 @min-[480px]:w-46 @min-[480px]:px-3"
          >
            <span class="px-2 text-lg font-bold">𝕏</span>
            <strong class="flex items-center gap-3 px-2 py-1">
              <House class="size-4 shrink-0 fill-current" />
              <span class="hidden @min-[480px]:inline">{{
                i18n.t('cleanup.navHome')
              }}</span>
            </strong>
            <template
              v-for="key in previewLinks"
              :key
            >
              <span
                v-if="visible.has(key)"
                class="flex items-center gap-3 px-2 py-1"
              >
                <component
                  :is="cleanupIcons[key]"
                  class="size-4 shrink-0"
                />
                <span class="hidden @min-[480px]:inline">{{
                  i18n.t(`cleanup.${key}`)
                }}</span>
              </span>
            </template>
            <span
              :class="{ 'mt-auto bg-muted font-bold': group === 'moreMenu' }"
              class="flex items-center gap-3 rounded-full px-2 py-1"
            >
              <CircleEllipsis class="size-4 shrink-0" />
              <span class="hidden @min-[480px]:inline">{{
                i18n.t('cleanup.navMore')
              }}</span>
            </span>
            <template v-if="group === 'navigation'">
              <strong
                v-if="visible.has('navPost')"
                class="mt-2 rounded-full bg-foreground p-2 text-center text-background"
              >
                <component
                  :is="cleanupIcons.navPost"
                  class="size-4 @min-[480px]:hidden"
                />
                <span class="hidden @min-[480px]:inline">{{
                  i18n.t('cleanup.navPost')
                }}</span>
              </strong>
              <div class="mt-auto flex items-center gap-2 pt-2">
                <img
                  :src="mountain"
                  class="size-8 rounded-full"
                  alt=""
                />
                <span class="hidden @min-[480px]:grid"
                  ><b>Orbit</b
                  ><span class="text-muted-foreground">@orbit</span></span
                >
              </div>
            </template>
          </div>
          <CleanupFeedPreview
            :group
            :visible
            class="flex-1"
          />
          <div
            v-if="group === 'moreMenu'"
            class="absolute bottom-11 left-2 z-10 grid max-h-55 w-52 max-w-[95%] gap-0.5 overflow-y-auto rounded-xl border bg-background py-1 text-xs/5 font-semibold shadow-lg"
          >
            <template
              v-for="key in MORE_MENU_ITEMS"
              :key
            >
              <span
                v-if="visible.has(key)"
                class="flex items-center gap-3 px-3 py-1"
              >
                <component
                  :is="cleanupIcons[key]"
                  class="size-4 shrink-0"
                />
                {{ i18n.t(`cleanup.${key}`) }}
              </span>
            </template>
            <span class="flex items-center gap-3 px-3 py-1">
              <Settings class="size-4 shrink-0" />
              {{ i18n.t('cleanup.navSettings') }}
            </span>
          </div>
        </div>
        <template v-else>
          <div
            v-if="overview"
            class="hidden shrink-0 flex-col items-center gap-3 px-3 py-2 @min-[480px]:flex"
          >
            <b class="text-base">𝕏</b>
            <House class="size-4 fill-current" />
            <template
              v-for="key in NAVIGATION_LINKS"
              :key
            >
              <component
                v-if="visible.has(key)"
                :is="cleanupIcons[key]"
                class="size-4"
              />
            </template>
            <CircleEllipsis class="size-4" />
          </div>
          <div
            class="flex min-w-0 flex-1 flex-col justify-start @min-[480px]:flex-row @min-[480px]:justify-center"
          >
            <CleanupFeedPreview
              :group
              :visible
              :class="{
                'hidden @min-[480px]:block':
                  group === 'rightColumn' && visible.has('sidebar'),
              }"
              class="shrink-0 @min-[480px]:shrink"
            />
            <CleanupSidebarPreview
              v-if="overview && visible.has('sidebar')"
              :visible
            />
          </div>
        </template>
      </div>
      <span
        v-if="
          (overview || group === 'navigation') && visible.has('floatingGrok')
        "
        class="absolute right-2 bottom-2 rounded-full bg-foreground px-2 py-1 font-semibold text-background"
        >Grok</span
      >
    </div>
  </figure>
</template>
