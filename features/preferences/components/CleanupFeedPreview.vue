<script lang="ts" setup>
import {
  ArrowLeft,
  Bookmark,
  Ellipsis,
  Heart,
  MessageCircle,
  Repeat2,
  Upload,
} from '@lucide/vue'
import { computed } from 'vue'
import { i18n } from '#i18n'
import coast from '~/assets/images/coast.svg'
import lighthouse from '~/assets/images/lighthouse.svg'
import mountain from '~/assets/images/mountain.svg'
import station from '~/assets/images/station.svg'
import { CLEANUP_ICONS } from '../constants/cleanup'
import type { CleanupGroup, CleanupRule } from '../types'

/**
 * Render only the parts of the timeline relevant to the selected editor.
 */
interface Props {
  /**
   * An omitted category shows the home feed in the overview.
   */
  group?: CleanupGroup['id']
  /**
   * Rules whose corresponding controls remain visible in the selected comparison.
   */
  visible: ReadonlySet<CleanupRule>
}

/**
 * The current group determines which sample posts appear in the feed.
 */
const props = defineProps<Props>()

/**
 * Home tabs anchor timeline content and the sidebar comparison.
 */
const shouldShowHomeTabs = computed(
  () =>
    !props.group
    || ['timeline', 'spaces', 'rightColumn', 'navigation', 'moreMenu'].includes(
      props.group,
    ),
)

/**
 * Fill gaps left by hidden recommendations or a Space card with ordinary posts.
 */
const postAuthors = computed(() => {
  const authors = [
    {
      name: 'Orbit',
      avatar: mountain,
      badge: 'blueChecks',
      color: 'fill-sky-500',
      text: 'coast',
      image: coast,
      time: '2h',
      likes: 96,
    },
    {
      name: 'Studio',
      avatar: station,
      badge: 'officialChecks',
      color: 'fill-amber-500',
      text: 'studio',
      image: station,
      time: '3h',
      likes: 41,
    },
    {
      name: 'City',
      avatar: lighthouse,
      badge: 'officialChecks',
      color: 'fill-slate-500',
      text: 'city',
      image: undefined,
      time: '5h',
      likes: 72,
    },
  ] as const

  if (!props.group) {
    const replacements = ['recommendations', 'liveCards'] as const
    const hidden = replacements.filter(key => !props.visible.has(key))

    return authors.slice(0, 1 + hidden.length)
  }

  const [orbit, studio, city] = authors

  switch (props.group) {
    case 'timeline':
      return [
        orbit,
        ...(props.visible.has('liveCards') ? [] : [studio]),
        ...(props.visible.has('recommendations') ? [] : [city]),
      ]
    case 'spaces':
      return props.visible.has('spaceCards') ? [orbit] : [orbit, studio]
    case 'navigation':
    case 'badges':
      return authors
    case 'rightColumn':
      return [orbit, studio]
    default:
      return [orbit]
  }
})

/**
 * Compact feed rows keep replacement posts inside the fixed-height scenes.
 */
const isCompact = computed(
  () =>
    !props.group || ['navigation', 'timeline', 'spaces'].includes(props.group),
)

/**
 * Keep the Space example on the host's post, separate from the replacement post.
 */
const shouldShowSpaceRing = computed(
  () => props.group === 'spaces' && props.visible.has('spaceRings'),
)

/**
 * Fit the post media to the remaining space in each preview.
 */
const mediaSize = computed(() => {
  switch (props.group) {
    case 'actions':
      return 'aspect-video'
    case 'moreMenu':
      return 'h-32'
    case 'navigation':
      return 'h-21'
    case 'spaces':
      return props.visible.has('homeSpaces') ? 'h-10' : 'h-20'
    case 'timeline':
      return 'h-18'
    case 'rightColumn':
      return 'h-24'
    default:
      return 'h-22'
  }
})

/**
 * Hosts in the horizontal Space recommendation strip.
 */
const HOSTS = ['Orbit', 'Studio']

/**
 * Preview each placement separately so the three switches remain independent.
 */
const PROMOTION_RULES = [
  'ads',
  'searchReplyAds',
  'promotedSuggestions',
] as const
</script>

<template>
  <div
    class="mx-auto w-full min-w-0 max-w-104 border-x text-xs/4 wrap-anywhere @min-[480px]:mx-0"
  >
    <template v-if="group === 'profile'">
      <div class="flex items-center gap-4 px-3 py-2 font-bold">
        <ArrowLeft class="size-4" />Orbit
      </div>
      <img
        :src="coast"
        alt=""
        class="h-20 w-full object-cover"
      />
      <div class="px-3 pb-3">
        <div class="flex flex-wrap items-center gap-1.5 py-1">
          <img
            :src="mountain"
            alt=""
            class="relative -mt-7 mr-auto size-14 rounded-full border-3 border-background"
          />
          <span
            v-if="visible.has('subscribeButton')"
            class="flex items-center gap-1 rounded-full bg-sky-600 px-2 py-1 font-semibold text-white"
          >
            <component
              :is="CLEANUP_ICONS.subscribeButton"
              class="size-3.5 shrink-0"
            />{{ i18n.t('cleanup.subscribe') }}
          </span>
          <b class="rounded-full bg-foreground px-3 py-1 text-background">{{
            i18n.t('cleanup.navFollow')
          }}</b>
        </div>
        <strong class="flex items-center gap-1 text-sm"
          >Orbit<component
            v-if="visible.has('blueChecks')"
            :is="CLEANUP_ICONS.blueChecks"
            class="size-4 fill-sky-500 text-white"
        /></strong>
        <span class="text-muted-foreground">@orbit</span>
        <div
          class="mt-2 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground"
        >
          <span
            ><b class="text-foreground">128</b>
            {{ i18n.t('cleanup.sample.following') }}</span
          >
          <span
            ><b class="text-foreground">2.4K</b>
            {{ i18n.t('cleanup.sample.followers') }}</span
          >
        </div>
      </div>
      <div
        class="flex items-center justify-around gap-2 border-b px-2 text-[11px] text-muted-foreground"
      >
        <b class="border-b-3 border-sky-500 py-2 text-foreground">{{
          i18n.t('cleanup.posts')
        }}</b>
        <span>{{ i18n.t('cleanup.sample.replies') }}</span>
        <span
          v-if="visible.has('subscriberTab')"
          class="flex items-center gap-1"
          ><component
            :is="CLEANUP_ICONS.subscriberTab"
            class="size-3.5 shrink-0"
          />{{ i18n.t('cleanup.subscribers') }}</span
        >
        <span>{{ i18n.t('cleanup.sample.media') }}</span>
      </div>
    </template>
    <div
      v-else-if="shouldShowHomeTabs"
      class="flex items-center justify-around border-b"
    >
      <strong class="border-b-3 border-sky-500 py-2">{{
        i18n.t('cleanup.sample.forYou')
      }}</strong>
      <span class="text-muted-foreground">{{
        i18n.t('cleanup.sample.following')
      }}</span>
    </div>
    <div
      v-if="(!group || group === 'spaces') && visible.has('homeSpaces')"
      class="flex gap-2 overflow-hidden border-b p-2"
    >
      <span
        v-for="name in HOSTS"
        :key="name"
        class="flex items-center gap-1.5 rounded-full bg-violet-600 px-2.5 py-1 font-semibold whitespace-nowrap text-white"
      >
        <component
          :is="CLEANUP_ICONS.homeSpaces"
          class="size-4"
        />{{ name }} · {{ i18n.t('cleanup.sample.space') }}
      </span>
    </div>
    <div
      v-for="author in postAuthors"
      :key="author.name"
      :class="isCompact ? 'px-3 py-2' : 'p-3'"
      class="flex gap-2 border-b"
    >
      <div class="relative size-8 shrink-0">
        <img
          :src="author.avatar"
          :class="[
            author.name === 'Studio' ? 'rounded-md' : 'rounded-full',
            {
              'ring-2 ring-violet-500 ring-offset-2 ring-offset-background':
                shouldShowSpaceRing && author.name === 'Orbit',
            },
          ]"
          alt=""
          class="size-full object-cover"
        />
        <component
          v-if="shouldShowSpaceRing && author.name === 'Orbit'"
          :is="CLEANUP_ICONS.spaceCards"
          class="absolute -right-1 -bottom-1 size-4 rounded-full bg-violet-600 p-0.5 text-white"
        />
      </div>
      <div class="min-w-0 flex-1 space-y-1.5">
        <div class="flex items-center gap-1">
          <strong>{{ author.name }}</strong>
          <component
            v-if="visible.has(author.badge)"
            :is="CLEANUP_ICONS[author.badge]"
            :class="author.color"
            class="size-4 shrink-0 text-white"
          />
          <component
            v-if="author.name === 'Orbit' && visible.has('affiliations')"
            :is="CLEANUP_ICONS.affiliations"
            class="size-3.5 shrink-0 rounded-xs bg-foreground p-0.5 text-background"
          />
          <span class="mr-auto truncate text-muted-foreground"
            >@{{ author.name.toLowerCase() }} · {{ author.time }}</span
          >
          <component
            v-if="visible.has('postGrok')"
            :is="CLEANUP_ICONS.postGrok"
            class="size-4 shrink-0 text-muted-foreground"
          />
          <Ellipsis class="size-4 shrink-0 text-muted-foreground" />
        </div>
        <p>{{ i18n.t(`cleanup.sample.${author.text}`) }}</p>
        <template v-if="group === 'spaces' && author.name === 'Orbit'">
          <div
            v-if="visible.has('spaceCards')"
            class="space-y-3 rounded-xl bg-linear-to-br from-violet-700 to-purple-500 p-3 text-white"
          >
            <div class="flex items-center gap-1.5">
              <component
                :is="CLEANUP_ICONS.spaceCards"
                class="size-4"
              />{{ i18n.t('cleanup.sample.space') }} · Orbit
            </div>
            <strong class="block text-sm">{{
              i18n.t('cleanup.sample.photography')
            }}</strong>
            <div
              class="rounded-full bg-white py-1.5 text-center font-semibold text-violet-700"
            >
              {{ i18n.t('cleanup.sample.listen') }}
            </div>
          </div>
        </template>
        <img
          v-else-if="author.image && group !== 'badges' && group !== 'profile'"
          :src="author.image"
          :class="mediaSize"
          alt=""
          class="w-full rounded-xl border object-cover"
        />
        <div
          class="flex items-center justify-between gap-1 pt-1 text-[10px] text-muted-foreground"
        >
          <span class="flex items-center gap-1"
            ><MessageCircle class="size-3.5" />8</span
          >
          <span class="flex items-center gap-1"
            ><Repeat2 class="size-3.5" />15</span
          >
          <span class="flex items-center gap-1"
            ><Heart class="size-3.5" />{{ author.likes }}</span
          >
          <span
            v-if="visible.has('views')"
            class="flex items-center gap-1"
            ><component
              :is="CLEANUP_ICONS.views"
              class="size-3.5"
            />2.4K</span
          >
          <Bookmark class="size-3.5" /><Upload class="size-3.5" />
        </div>
      </div>
    </div>
    <template v-if="!group || group === 'timeline'">
      <div
        v-if="visible.has('recommendations')"
        class="space-y-2 border-b p-3"
      >
        <strong class="flex items-center gap-2"
          ><component
            :is="CLEANUP_ICONS.recommendations"
            class="size-4"
          />{{ i18n.t('cleanup.suggestions') }}</strong
        >
        <div class="flex items-center gap-2">
          <img
            :src="lighthouse"
            alt=""
            class="size-8 rounded-full"
          />
          <span class="mr-auto grid"
            ><b>Harbor</b
            ><span class="text-muted-foreground">@harbor</span></span
          >
          <b class="rounded-full bg-foreground px-3 py-1 text-background">{{
            i18n.t('cleanup.navFollow')
          }}</b>
        </div>
      </div>
      <div
        v-if="visible.has('liveCards')"
        class="space-y-2 border-b p-3"
      >
        <strong class="flex items-center gap-2"
          ><component
            :is="CLEANUP_ICONS.liveCards"
            class="size-4"
          />{{ i18n.t('cleanup.sidebarLive') }}</strong
        >
        <div class="relative overflow-hidden rounded-xl">
          <img
            :src="station"
            alt=""
            class="h-20 w-full object-cover"
          />
          <span
            class="absolute bottom-2 left-2 flex items-center gap-1 rounded-sm bg-rose-600 px-1.5 py-0.5 text-white"
            ><component
              :is="CLEANUP_ICONS.sidebarLive"
              class="size-3.5"
            />Studio · 326</span
          >
        </div>
      </div>
    </template>
    <template v-if="group === 'promotions'">
      <div
        v-for="key in PROMOTION_RULES.filter(rule => visible.has(rule))"
        :key
        class="flex items-center gap-2 border-t p-3"
      >
        <img
          :src="mountain"
          alt=""
          class="size-7 rounded-md"
        /><b class="mr-auto">{{ i18n.t(`cleanup.${key}`) }}</b>
        <component
          :is="CLEANUP_ICONS[key]"
          class="size-4"
        />{{ i18n.t('cleanup.promoted') }}
      </div>
    </template>
  </div>
</template>
