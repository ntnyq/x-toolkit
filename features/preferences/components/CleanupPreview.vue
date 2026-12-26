<script lang="ts" setup>
import {
  BadgeCheck,
  Bell,
  Building2,
  ChartNoAxesColumn,
  Heart,
  House,
  MessageCircle,
  Radio,
  Repeat2,
  Search,
  Users,
} from '@lucide/vue'
import { computed, shallowRef, watch } from 'vue'
import { i18n } from '#i18n'
import { ToggleGroup, ToggleGroupItem } from '~/components/ui/toggle-group'
import { canHideAds } from '../composables/useCleanupPreferences'
import { recommendedRules, sidebarModules } from '../constants/cleanup'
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
const overview = computed(
  () =>
    !props.group
    || props.group === 'rightColumn'
    || props.group === 'navigation',
)

/**
 * @param key - Rule corresponding to one illustrated UI element.
 * @returns Whether the element remains in the simulated page.
 */
function isVisible(key: CleanupRule) {
  return (
    view.value === 'before'
    || !(props.suggest
      ? recommendedRules.includes(key)
      : props.preferences[key])
  )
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
      class="relative mx-3 flex min-h-55 justify-center overflow-hidden rounded-t-lg border border-b-0 bg-background text-[11px]/4 sm:mx-6"
    >
      <div
        v-if="overview"
        class="grid shrink-0 content-start justify-items-center gap-2.5 px-2 py-3 sm:px-5"
      >
        <b class="text-base">𝕏</b><House class="size-4" /><Bell
          class="size-4"
        />
        <span
          v-if="isVisible('navGrok')"
          class="font-bold"
          >Grok</span
        >
        <span
          v-if="isVisible('navPremium')"
          class="font-bold"
          >𝕏+</span
        >
        <Users
          v-if="isVisible('navCommunities')"
          class="size-4"
        />
      </div>
      <div class="min-w-0 max-w-100 flex-1 space-y-2 border-x p-3">
        <div
          v-if="(group === 'spaces' || !group) && isVisible('homeSpaces')"
          class="flex items-center gap-1.5 rounded-md bg-violet-500/10 px-2 py-1 text-violet-600 dark:text-violet-300"
        >
          <Radio class="size-3.5" /> Space · Orbit
        </div>
        <div class="flex flex-wrap items-center gap-1">
          <span
            :class="
              isVisible('spaceRings') && group === 'spaces'
                ? 'ring-2 ring-violet-500 ring-offset-1'
                : ''
            "
            class="mr-1 size-6 rounded-full bg-linear-to-tr from-indigo-600 via-blue-400 to-amber-100"
          />
          <strong>Orbit</strong>
          <BadgeCheck
            v-if="isVisible('blueChecks')"
            class="size-3.5 fill-sky-500 text-white"
          />
          <Building2
            v-if="isVisible('affiliations')"
            class="size-3.5 rounded-sm bg-foreground p-0.5 text-background"
          />
          <span class="hidden text-muted-foreground sm:inline">@orbit</span>
          <span
            v-if="group === 'profile' && isVisible('subscribeButton')"
            class="ml-auto rounded-full bg-foreground px-2 py-1 text-background"
            >{{ i18n.t('cleanup.subscribe') }}</span
          >
        </div>
        <div
          v-if="group === 'profile'"
          class="flex gap-5 border-b pb-1"
        >
          <b>{{ i18n.t('cleanup.posts') }}</b
          ><span v-if="isVisible('subscriberTab')">{{
            i18n.t('cleanup.subscribers')
          }}</span>
        </div>
        <div class="h-1.5 w-4/5 rounded-full bg-foreground/20" />
        <svg
          :class="
            group === 'spaces' || (!group && isVisible('homeSpaces'))
              ? 'h-14'
              : 'h-20'
          "
          viewBox="0 0 320 88"
          preserveAspectRatio="xMidYMid slice"
          class="w-full rounded-md"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient
              id="orbit-sky"
              x2="0"
              y2="1"
            >
              <stop stop-color="#8ab7ec" />
              <stop
                offset=".7"
                stop-color="#ffd0aa"
              />
              <stop
                offset="1"
                stop-color="#ffe5b5"
              />
            </linearGradient>
          </defs>
          <path
            fill="url(#orbit-sky)"
            d="M0 0H320V88H0Z"
          />
          <circle
            cx="208"
            cy="35"
            r="16"
            fill="#fff6d9"
          />
          <path
            fill="#8b93c6"
            d="M0 54L39 29 69 48 109 19 144 41 158 35 192 53 244 38 260 44 294 27 320 39V88H0Z"
          />
          <path
            fill="#536ca4"
            d="M0 31L26 39 53 51 81 43 138 57 189 60 227 55 288 40 320 30V88H0Z"
          />
          <path
            fill="#92bee2"
            d="M0 60H320V88H0Z"
          />
          <path
            fill="#ffdcbd"
            d="M180 60H227L200 63 216 65 183 69 201 66 192 64 211 62Z"
          />
          <path
            fill="#243961"
            d="M0 44L47 57 90 62 144 78 173 88H0ZM320 38L294 50 263 58 248 64 228 67 320 70Z"
          />
          <path
            fill="#142747"
            d="M0 58L16 64 22 39 28 65 40 68 47 49 53 71 116 88H0ZM320 55L304 65 298 43 293 67 268 71 245 80 205 88H320Z"
          />
        </svg>
        <div class="flex items-center justify-between text-muted-foreground">
          <MessageCircle class="size-3.5" /><Repeat2 class="size-3.5" /><Heart
            class="size-3.5"
          /><span
            v-if="isVisible('views')"
            class="flex gap-1"
            ><ChartNoAxesColumn class="size-3.5" />2.4K</span
          ><b v-if="isVisible('postGrok')">Grok</b>
        </div>
        <div
          v-if="group === 'spaces' && isVisible('spaceCards')"
          class="rounded-md bg-violet-600 p-2 text-white"
        >
          Space · Orbit Live
        </div>
        <div
          v-if="group === 'badges'"
          class="flex items-center gap-1 border-t pt-2"
        >
          Studio
          <BadgeCheck
            v-if="isVisible('officialChecks')"
            class="size-4 fill-amber-500 text-white"
          /><span class="ml-4"
            >City
            <BadgeCheck
              v-if="isVisible('officialChecks')"
              class="inline size-4 fill-slate-500 text-white"
          /></span>
        </div>
        <div
          v-if="group === 'timeline' || !group"
          class="flex flex-wrap gap-2 text-muted-foreground"
        >
          <span v-if="isVisible('recommendations')">{{
            i18n.t('cleanup.suggestions')
          }}</span>
          <span v-if="isVisible('liveCards')">{{
            i18n.t('cleanup.sidebarLive')
          }}</span>
          <span v-if="canHideAds && isVisible('ads')">{{
            i18n.t('cleanup.promoted')
          }}</span>
        </div>
      </div>
      <div
        v-if="overview && isVisible('sidebar')"
        class="w-[30%] space-y-1.5 p-2 text-[10px] sm:p-3 sm:text-[11px]"
      >
        <div class="rounded-full bg-muted px-2 py-1">
          <Search class="size-3.5" />
        </div>
        <template
          v-for="key in sidebarModules"
          :key
        >
          <div
            v-if="isVisible(key)"
            class="truncate rounded-sm bg-muted/70 px-1.5 py-0.5"
          >
            {{ i18n.t(`cleanup.${key}`) }}
          </div>
        </template>
      </div>
      <span
        v-if="overview && isVisible('floatingGrok')"
        class="absolute right-2 bottom-2 rounded-full bg-foreground px-2 py-1 font-semibold text-background"
        >Grok</span
      >
    </div>
  </figure>
</template>
