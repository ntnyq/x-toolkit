<script lang="ts" setup>
import { Ellipsis, Search } from '@lucide/vue'
import { i18n } from '#i18n'
import lighthouse from '~/assets/images/lighthouse.svg'
import mountain from '~/assets/images/mountain.svg'
import { cleanupIcons, SIDEBAR_MODULES } from '../constants/cleanup'
import type { CleanupRule } from '../constants/cleanup'

/**
 * Keep each module independent while the parent controls the whole sidebar.
 */
interface Props {
  /**
   * Modules left visible by the current comparison.
   */
  visible: ReadonlySet<CleanupRule>
}

defineProps<Props>()
</script>

<template>
  <div
    class="mx-auto w-full max-w-80 shrink-0 space-y-2 p-2 pb-9 wrap-anywhere @min-[480px]:mx-0 @min-[480px]:w-[37%]"
  >
    <div
      class="flex items-center gap-2 rounded-full border px-3 py-1.5 text-muted-foreground"
    >
      <Search class="size-3.5" />{{ i18n.t('cleanup.sample.search') }}
    </div>
    <template
      v-for="key in SIDEBAR_MODULES"
      :key
    >
      <div
        v-if="visible.has(key)"
        :class="
          key === 'footer' ? 'text-muted-foreground' : 'rounded-xl border p-2'
        "
        class="space-y-1.5"
      >
        <div
          :class="{ 'font-bold': key !== 'footer' }"
          class="flex items-center gap-1.5"
        >
          <component
            :is="cleanupIcons[key]"
            class="size-3.5 shrink-0"
          />
          {{ i18n.t(`cleanup.${key}`) }}
          <Ellipsis
            v-if="key === 'footer'"
            class="size-3.5"
          />
        </div>
        <div
          v-if="key === 'sidebarLive'"
          class="flex items-center gap-1.5"
        >
          <img
            :src="mountain"
            alt=""
            class="size-5 rounded-full"
          />Orbit
          <span
            class="ml-auto flex items-center gap-1 rounded-full border border-rose-500 px-1.5"
            ><component
              :is="cleanupIcons.spaceCards"
              class="size-3 text-rose-500"
            />326</span
          >
        </div>
        <p v-else-if="key === 'news'">{{ i18n.t('cleanup.sample.city') }}</p>
        <div
          v-else-if="key === 'trends'"
          class="flex items-center justify-between text-muted-foreground"
        >
          <span>#Orbit · 12K</span><Ellipsis class="size-3.5" />
        </div>
        <div
          v-else-if="key === 'suggestions'"
          class="flex flex-wrap items-center gap-1"
        >
          <img
            :src="lighthouse"
            alt=""
            class="size-5 rounded-full"
          />Harbor
          <b
            class="ml-auto rounded-full bg-foreground px-2 py-0.5 text-background"
            >{{ i18n.t('cleanup.navFollow') }}</b
          >
        </div>
        <b
          v-else-if="key === 'subscription'"
          class="block w-fit rounded-full bg-sky-600 px-3 py-1 text-white"
          >{{ i18n.t('cleanup.subscribe') }}</b
        >
      </div>
    </template>
  </div>
</template>
