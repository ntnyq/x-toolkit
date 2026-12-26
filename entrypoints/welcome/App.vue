<script lang="ts" setup>
import {
  Archive,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clapperboard,
  Download,
  FolderOpen,
  History,
  Images,
  Pin,
  Play,
  Search,
} from '@lucide/vue'
import { i18n } from '#i18n'
import coast from '~/assets/images/coast.svg'
import lighthouse from '~/assets/images/lighthouse.svg'
import mountain from '~/assets/images/mountain.svg'
import station from '~/assets/images/station.svg'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Button } from '~/components/ui/button'
import { useTheme } from '~/composables/useTheme'
import { getDocsUrl } from '~/constants/languages'
import { activeLocale } from '~/utils/language'

const { themeStyle } = useTheme()

/**
 * Equal placement for the extension's three independent tools.
 */
const features = computed(
  () =>
    [
      {
        icon: Download,
        title: 'browsingHistory.media',
        description: 'browsingHistory.mediaHelp',
        action: 'browsingHistory.downloads',
        href: '/options.html#downloads',
      },
      {
        icon: History,
        title: 'browsingHistory.title',
        description: 'browsingHistory.find',
        action: 'browsingHistory.settings',
        href: '/options.html#browsing-history',
      },
      {
        icon: Archive,
        title: 'archive.title',
        description: 'browsingHistory.archiveHelp',
        action: 'browsingHistory.archiveGuide',
        href: `${getDocsUrl(activeLocale.value)}guide/archives`,
      },
    ] as const,
)

const { t } = i18n
/**
 * Header links in keyboard navigation order.
 */
const navigation = ['help', 'settings'] as const
/**
 * Bundled archive samples that work offline.
 */
const thumbnails = [station, mountain, lighthouse]
/**
 * Localized search term highlighted in the welcome preview.
 */
const keyword = t('browsingHistory.sea')
/**
 * Localized sample text split around the matching search term.
 */
const examples = [t('browsingHistory.morning'), t('browsingHistory.walk')].map(
  text => text.split(keyword),
)
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background font-sans text-foreground"
  >
    <SurfaceHeader
      :title="t('extension.name')"
      class="border-b px-4 py-3 sm:px-8 sm:py-4"
    >
      <Button
        v-for="item in navigation"
        :key="item"
        :aria-label="t(item === 'help' ? 'guide.title' : 'common.settings')"
        :href="
          item === 'help' ? '/options.html#help' : '/options.html#downloads'
        "
        as="a"
        variant="ghost"
        size="sm"
        class="px-2 text-xs text-muted-foreground"
        ><UiIcon :name="item" /><span class="hidden sm:inline">{{
          t(item === 'help' ? 'guide.title' : 'common.settings')
        }}</span></Button
      >
    </SurfaceHeader>
    <div class="mx-auto max-w-280 px-4 py-8 text-center sm:px-5 sm:py-14">
      <h2 class="text-2xl font-semibold sm:text-[32px] sm:leading-tight">
        {{ t('browsingHistory.welcome') }}
      </h2>
      <p class="mt-4 text-sm text-muted-foreground">
        {{ t('welcome.intro') }}
      </p>
      <Button
        as="a"
        href="https://x.com/home"
        target="_blank"
        rel="noreferrer"
        class="mt-5 h-10 px-6"
        >{{ t('common.openX') }}<ArrowUpRight
      /></Button>
      <div
        class="mx-auto mt-7 grid max-w-md gap-4 text-left sm:mt-11 md:max-w-none md:grid-cols-3 md:gap-5"
      >
        <section
          v-for="(feature, index) in features"
          :key="feature.title"
          class="flex min-w-0 flex-col overflow-hidden rounded-2xl border"
        >
          <div
            aria-hidden="true"
            class="grid h-46 place-items-center border-b bg-secondary px-4 sm:h-51 lg:px-8"
          >
            <div
              class="flex h-36 w-full min-w-0 max-w-76 flex-col justify-between rounded-xl bg-background p-3.5 text-xs shadow-sm ring-1 ring-border"
            >
              <template v-if="index === 0">
                <div
                  class="relative -mx-1.5 -mt-1.5 grid h-25 place-items-center overflow-hidden rounded-md"
                >
                  <img
                    :src="coast"
                    alt=""
                    class="absolute size-full object-cover"
                  />
                  <span
                    class="relative grid size-8 place-items-center rounded-full border border-white/80 bg-black/50 text-white"
                    ><Play class="size-3.5 fill-current"
                  /></span>
                  <span
                    class="absolute right-1 bottom-1 rounded-sm bg-black/65 px-1 text-[10px] text-white"
                    >01:24</span
                  >
                </div>
                <div class="flex items-center gap-2">
                  <strong>1080p</strong
                  ><span class="mr-auto text-muted-foreground">MP4</span
                  ><span class="flex items-center gap-1 text-emerald-600"
                    ><Check class="size-3.5" />{{
                      t('browsingHistory.downloaded')
                    }}</span
                  >
                </div>
              </template>
              <template v-else-if="index === 1">
                <div class="flex items-center gap-2 rounded-md bg-control p-2">
                  <Search class="size-4" />{{ keyword }}
                </div>
                <div
                  v-for="(example, i) in examples"
                  :key="i"
                  class="flex items-center gap-2 pb-2 text-[11px] text-muted-foreground"
                >
                  <span>{{ i ? '12:43' : '12:48' }}</span
                  ><span
                    class="size-1.5 shrink-0 rounded-full bg-muted-foreground"
                  /><span class="mr-auto truncate text-foreground"
                    >{{ example[0]
                    }}<mark class="rounded-sm bg-amber-400/40 text-inherit">{{
                      keyword
                    }}</mark>{{ example[1] }}</span
                  ><component
                    :is="i ? Images : Clapperboard"
                    class="size-3.5 shrink-0"
                  />
                </div>
              </template>
              <template v-else>
                <div class="flex items-center gap-2">
                  <FolderOpen class="size-4" /><strong class="mr-auto"
                    >@mori_walk</strong
                  ><span class="truncate text-muted-foreground"
                    >36 {{ t('archive.posts') }}</span
                  >
                </div>
                <div class="grid h-18 grid-cols-3 gap-1">
                  <img
                    v-for="src in thumbnails"
                    :key="src"
                    :src
                    alt=""
                    class="h-18 w-full rounded-md object-cover"
                  />
                </div>
                <div
                  class="flex items-center gap-1 text-[11px] text-muted-foreground"
                >
                  <Images class="size-3.5" />48 {{ t('archive.photo')
                  }}<Clapperboard class="ml-2 size-3.5" />6
                  {{ t('archive.video') }}
                </div>
              </template>
            </div>
          </div>
          <div class="flex flex-1 flex-col items-start p-5 lg:p-6">
            <h3 class="flex items-center gap-2.5 text-lg font-semibold">
              <component
                :is="feature.icon"
                class="size-5 shrink-0"
              />{{ t(feature.title) }}
            </h3>
            <p class="mt-3 mb-5 flex-1 text-sm/relaxed text-muted-foreground">
              {{ t(feature.description) }}
            </p>
            <a
              :href="feature.href"
              rel="noreferrer"
              class="flex items-center gap-2 text-sm font-medium hover:underline"
              >{{ t(feature.action) }}<ArrowRight class="size-4"
            /></a>
          </div>
        </section>
      </div>
      <p
        class="mt-8 flex items-start justify-center gap-2 text-left text-[13px] text-muted-foreground"
      >
        <Pin class="mt-0.5 size-4 shrink-0" />{{ t('browsingHistory.pin') }}
      </p>
    </div>
  </main>
</template>
