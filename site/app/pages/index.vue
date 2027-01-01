<script lang="ts" setup>
import {
  Archive,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  ChevronRight,
  Download,
  Files,
  History,
  Languages,
  Link2,
  ListChecks,
  MonitorPlay,
  Moon,
  NotebookPen,
  PanelRightClose,
  Play,
  Plus,
  ScanEye,
  Sun,
  Users,
} from '@lucide/vue'
import { useDark, useMounted } from '@vueuse/core'
import { computed, shallowRef } from 'vue'
import { definePageMeta, navigateTo, useI18n, useNuxtApp } from '#imports'
import toolkitIcon from '../../../assets/images/toolkit.svg'
import { Button } from '../../../components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '../../../components/ui/collapsible'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '../../../components/ui/select'
import {
  getDocsUrl,
  getSiteCode,
  LOCALES,
  resolveSiteLocale,
} from '../../../constants/languages'
import { REPOSITORY_URL } from '../../../constants/project'
import { version } from '../../../package.json'

definePageMeta({
  alias: LOCALES.map(locale => `/${getSiteCode(locale)}`),
  /**
   * Apply the language from a documentation link before opening the shared homepage.
   */
  async middleware(to) {
    if (to.path === '/') {
      return
    }

    const i18n = useNuxtApp().$i18n
    const language = i18n.localeCodes.value.find(
      code => to.path.split('/')[1] === code,
    )

    if (language) {
      await i18n.setLocale(language)
    }

    return navigateTo(
      { path: '/', query: to.query, hash: to.hash },
      { replace: true },
    )
  },
})

/**
 * Follow the system theme until the visitor picks an appearance.
 */
const isDark = useDark({
  storageKey: 'x-toolkit-theme',
  disableTransition: false,
})
/**
 * Defer the browser preference in the toggle label until hydration.
 */
const isMounted = useMounted()

/**
 * Current translations and the languages available in the header.
 */
const { locale, locales, setLocale, t } = useI18n()

/**
 * Only one question is expanded, and the current answer can be closed.
 */
const expandedQuestion = shallowRef<string>()

/**
 * English documentation lives at the root. Each translation has its own path.
 */
const docs = computed(() => getDocsUrl(resolveSiteLocale(locale.value)))

/**
 * Use plain text in place of the X logo in browser and social card titles.
 */
const title = computed(() => `${t('title', { x: 'X' })} | ${t('name')}`)
/**
 * Summary reused by search engines and social cards.
 */
const description = computed(() => t('description'))
/**
 * Localized alternative text for the shared preview image.
 */
const imageAlt = computed(() => t('imageAlt'))

useHead(useLocaleHead())
useHead({
  link: [
    {
      rel: 'icon',
      href: toolkitIcon,
    },
  ],
})
useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
  ogSiteName: () => t('name'),
  ogImageAlt: imageAlt,
  twitterTitle: title,
  twitterDescription: description,
  twitterImageAlt: imageAlt,
})

/**
 * Pair each localized guide with an accent shared by its icon and link states.
 */
const tools = [
  {
    key: 'downloads',
    accent: 'text-sky-700 dark:text-sky-300',
    icon: Download,
    link: 'guide/downloads',
  },
  {
    key: 'bookmarks',
    accent: 'text-amber-700 dark:text-amber-300',
    icon: Bookmark,
    link: 'guide/bookmarks',
  },
  {
    key: 'circle',
    accent: 'text-indigo-700 dark:text-indigo-300',
    icon: Users,
    link: 'guide/getting-started#interaction-circle',
  },
  {
    key: 'browsingHistory',
    accent: 'text-violet-700 dark:text-violet-300',
    icon: History,
    link: 'guide/getting-started#browsing-history',
  },
  {
    key: 'visibility',
    accent: 'text-teal-700 dark:text-teal-300',
    icon: ScanEye,
    link: 'guide/visibility',
  },
  {
    key: 'notes',
    accent: 'text-violet-700 dark:text-violet-300',
    icon: NotebookPen,
    link: 'guide/notes',
  },
  {
    key: 'backup',
    accent: 'text-teal-700 dark:text-teal-300',
    icon: Download,
    link: 'guide/backup',
  },
  {
    key: 'relationships',
    accent: 'text-rose-700 dark:text-rose-300',
    icon: Users,
    link: 'guide/relationships',
  },
  {
    key: 'ai',
    accent: 'text-blue-700 dark:text-blue-300',
    icon: Languages,
    link: 'guide/ai',
  },
  {
    key: 'sharing',
    accent: 'text-blue-700 dark:text-blue-300',
    icon: Link2,
    link: 'guide/reading#share-links',
  },
  {
    key: 'reading',
    accent: 'text-amber-700 dark:text-amber-300',
    icon: BookOpen,
    link: 'guide/reading',
  },
  {
    key: 'archives',
    accent: 'text-cyan-700 dark:text-cyan-300',
    icon: Archive,
    link: 'guide/archives',
  },
  {
    key: 'player',
    accent: 'text-indigo-700 dark:text-indigo-300',
    icon: Play,
    link: 'guide/player',
  },
  {
    key: 'cleanup',
    accent: 'text-emerald-700 dark:text-emerald-300',
    icon: PanelRightClose,
    link: 'guide/cleanup',
  },
  {
    key: 'quality',
    accent: 'text-violet-700 dark:text-violet-300',
    icon: MonitorPlay,
    link: 'guide/downloads',
  },
  {
    key: 'batch',
    accent: 'text-sky-700 dark:text-sky-300',
    icon: ListChecks,
    link: 'guide/downloads',
  },
  {
    key: 'downloadHistory',
    accent: 'text-amber-700 dark:text-amber-300',
    icon: Files,
    link: 'guide/downloads',
  },
]

/**
 * Guide section linked from each answer.
 */
const questions = [
  { key: 'browsers', link: 'guide/getting-started' },
  { key: 'download', link: 'guide/getting-started' },
  { key: 'player', link: 'guide/player#shortcuts' },
  { key: 'cleanup', link: 'guide/cleanup#restore' },
  { key: 'api', link: 'guide/archives' },
  { key: 'ai', link: 'guide/ai' },
  { key: 'privacy', link: 'guide/permissions' },
  { key: 'support', link: 'guide/getting-started#support' },
]
</script>

<template>
  <div>
    <header class="border-b border-line">
      <div
        class="page-width grid grid-cols-[1fr_auto] items-center gap-y-3.5 py-3.5 md:h-19 md:grid-cols-[1fr_auto_1fr] md:py-0 compact:h-16.5"
      >
        <NuxtLink
          to="/"
          class="nav-link flex w-fit items-center gap-1.5 text-[19px] font-[760] tracking-[-0.034em] sm:gap-2.5 sm:text-[21px]"
        >
          <img
            :src="toolkitIcon"
            width="36"
            height="36"
            alt=""
          />
          {{ t('name') }}
        </NuxtLink>
        <nav
          class="col-span-full row-start-2 flex items-center justify-center gap-8.5 text-[14px] font-[550] md:col-auto md:row-auto md:text-[15px]"
        >
          <a
            href="#features"
            class="nav-link"
            >{{ t('features') }}</a
          >
          <a
            href="#faq"
            class="nav-link"
            >{{ t('faq') }}</a
          >
          <a
            :href="docs"
            target="_blank"
            rel="noopener noreferrer"
            class="flex items-center gap-0.75 nav-link"
          >
            {{ t('docs') }} <ArrowUpRight :size="15" />
          </a>
        </nav>
        <div class="flex items-center justify-self-end sm:gap-1.5">
          <Select
            @update:model-value="setLocale"
            :model-value="locale"
          >
            <SelectTrigger
              :aria-label="t('language')"
              :title="t('language')"
              class="size-9.5 cursor-pointer justify-center rounded-full border-0 bg-transparent p-0 hover:bg-hover focus:ring-brand [&>svg:last-child]:hidden"
            >
              <Languages :size="20" />
            </SelectTrigger>
            <SelectContent
              align="end"
              class="border-line bg-surface text-ink shadow-panel"
            >
              <SelectItem
                v-for="item in locales"
                :key="item.code"
                :value="item.code"
                :lang="item.language"
                class="cursor-pointer focus:bg-hover focus:text-ink"
                >{{ item.name }}</SelectItem
              >
            </SelectContent>
          </Select>
          <Button
            @click="isDark = !isDark"
            :aria-label="t('appearance')"
            :aria-pressed="isMounted && isDark"
            variant="ghost"
            size="icon"
            class="grid size-9.5 place-items-center rounded-full hover:bg-hover dark:hover:bg-hover motion-safe:transition-colors motion-safe:duration-200"
          >
            <Sun
              class="theme-icon size-5 -rotate-90 scale-50 opacity-0 dark:rotate-0 dark:scale-100 dark:opacity-100"
            />
            <Moon
              class="theme-icon size-4.75 dark:rotate-90 dark:scale-50 dark:opacity-0"
            />
          </Button>
        </div>
      </div>
    </header>
    <main>
      <div
        class="relative isolate px-4 pt-9.5 pb-10 text-center md:pt-[clamp(38px,5.6vh,76px)] md:pb-18 compact:pt-8"
      >
        <div
          aria-hidden="true"
          class="absolute inset-x-0 top-[32%] bottom-0 -z-10 bg-linear-to-b from-transparent to-tint mask-[linear-gradient(transparent,black_45%,black_72%,transparent)]"
        >
          <div
            class="size-full bg-[radial-gradient(circle,#77b8e480_1px,transparent_1.3px)] bg-size-[16px_16px] bg-center"
          />
        </div>
        <a
          :href="`${REPOSITORY_URL}/releases`"
          target="_blank"
          rel="noopener noreferrer"
          class="group hero-link mx-auto w-fit gap-2 border-line bg-surface py-1 pr-2.5 pl-1.25 text-[13px] font-[550] hover:border-brand/40 hover:text-accent"
        >
          <span
            class="rounded-full bg-tint px-2.25 py-0.5 font-[660] text-accent"
            >v{{ version }}</span
          >
          {{ t('release') }}
          <ChevronRight
            :size="14"
            class="motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:group-hover:translate-x-0.5"
          />
        </a>
        <I18nT
          :class="
            locale.startsWith('zh')
              ? 'text-[10.5vw] tracking-tight md:text-[clamp(34px,5.7vw,80px)]'
              : 'text-[9.7vw] tracking-[-0.033em] md:text-[clamp(36px,6.3vw,88px)] compact:text-[min(6.3vw,72px)]'
          "
          keypath="title"
          tag="h1"
          scope="global"
          class="mt-5.25 mb-3.75 leading-[1.09] font-[780] text-balance [word-spacing:0.025em] compact:mt-4 compact:mb-3"
        >
          <template #x>
            <span
              role="img"
              aria-label="X"
              class="inline-block size-[1em] mask-[url('simple-icons/icons/x.svg')] mask-contain mask-center mask-no-repeat bg-current align-[-0.035em] text-[0.85em]"
            />
          </template>
        </I18nT>
        <p
          class="mx-auto max-w-135 text-[17px] tracking-[-0.017em] text-balance text-muted md:text-[20px]"
        >
          {{ t('tagline') }}
        </p>
        <div
          class="mt-6 mb-9 flex flex-wrap items-center justify-center gap-2 md:mt-7 md:mb-12 md:gap-3.5 compact:mt-6 compact:mb-9.5"
        >
          <a
            class="hero-action border-transparent bg-ink text-surface hover:bg-ink/90 hover:shadow-lg"
            href="https://chromewebstore.google.com/detail/jpialchpmmppdegagfhibhmpfaocjiep"
            target="_blank"
            rel="noopener noreferrer"
          >
            <img
              src="/landing/chrome.svg"
              alt=""
              width="22"
              height="22"
              class="w-4.75 md:w-5.5"
            />
            {{ t('installChrome') }}
          </a>
          <a
            class="hero-action border-transparent bg-ink text-surface hover:bg-ink/90 hover:shadow-lg"
            href="https://addons.mozilla.org/firefox/addon/x-toolkit-ntnyq/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <img
              src="/landing/firefox.svg"
              alt=""
              width="22"
              height="22"
              class="w-4.75 md:w-5.5"
            />
            {{ t('installFirefox') }}
          </a>
          <a
            :href="REPOSITORY_URL"
            target="_blank"
            rel="noopener noreferrer"
            class="hero-action border-[#aab8c2] bg-surface hover:border-ink/60 hover:bg-hover"
          >
            <span
              aria-hidden="true"
              class="size-4.75 mask-[url('simple-icons/icons/github.svg')] mask-contain mask-center mask-no-repeat bg-current md:size-5.5"
            />
            {{ t('source') }}
          </a>
        </div>
        <DownloadDemo />
      </div>
      <section
        id="features"
        class="page-width py-9 max-sm:w-[86%] sm:py-13"
      >
        <h2 class="section-title">{{ t('heading') }}</h2>
        <div class="grid gap-5 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
          <a
            v-for="tool in tools"
            :key="tool.key"
            :href="docs + tool.link"
            :class="tool.accent"
            target="_blank"
            rel="noopener noreferrer"
            class="group rounded-[22px] border border-line bg-surface px-5 py-7 text-center shadow-[0_4px_16px_-4px_#172e461a] hover:border-current/50 hover:shadow-panel focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current motion-safe:transition-[translate,box-shadow,border-color,background-color] motion-safe:duration-200 motion-safe:ease-out motion-safe:hover:-translate-y-1 dark:bg-hover/25"
          >
            <div
              class="mx-auto grid size-16 place-items-center rounded-2xl bg-current/10 group-hover:bg-current/15 group-focus-visible:bg-current/15 motion-safe:transition-colors motion-safe:duration-200"
            >
              <component
                :is="tool.icon"
                :size="34"
                :stroke-width="1.8"
              />
            </div>
            <h3
              class="mt-4 mb-2 flex items-center justify-center gap-1.25 text-[19px] font-bold tracking-tight motion-safe:transition-colors motion-safe:duration-200"
            >
              <span
                class="text-ink group-hover:text-inherit group-focus-visible:text-inherit"
              >
                {{ t(`tools.${tool.key}.title`) }}
              </span>
              <ChevronRight
                :size="17"
                class="shrink-0 motion-safe:transition-[color,translate] motion-safe:duration-200 motion-safe:group-hover:translate-x-1"
              />
            </h3>
            <p class="leading-[1.65] text-balance text-muted">
              {{ t(`tools.${tool.key}.text`) }}
            </p>
          </a>
        </div>
      </section>
      <ScreenshotGallery />
      <section
        id="faq"
        class="page-width max-w-184 py-9 max-sm:w-[86%] sm:py-13"
      >
        <h2 class="section-title">{{ t('faq') }}</h2>
        <Collapsible
          @update:open="expandedQuestion = $event ? item.key : undefined"
          v-for="item in questions"
          :key="item.key"
          :open="expandedQuestion === item.key"
          :unmount-on-hide="false"
          class="group border-t border-line"
        >
          <CollapsibleTrigger
            class="flex w-full cursor-pointer items-center justify-between gap-3 py-5.5 text-start text-[18px] font-semibold data-[state=open]:text-accent hover:text-accent motion-safe:transition-colors motion-safe:duration-200"
          >
            {{ t(`questions.${item.key}.title`) }}
            <Plus
              :size="20"
              class="flex-none group-data-[state=open]:rotate-45 motion-safe:transition-transform motion-safe:duration-200"
            />
          </CollapsibleTrigger>
          <CollapsibleContent class="faq-answer overflow-hidden">
            <p class="pr-6.5 pb-5.5 leading-[1.65] text-muted">
              {{ t(`questions.${item.key}.text`) }}
              <a
                :href="docs + item.link"
                target="_blank"
                rel="noopener noreferrer"
                class="text-accent hover:underline"
                >{{ t(`questions.${item.key}.label`) }}</a
              >
            </p>
          </CollapsibleContent>
        </Collapsible>
      </section>
    </main>
    <footer
      class="page-width flex flex-wrap items-center justify-center gap-3.75 border-t border-line pt-8 pb-10.5 text-[14px] text-muted md:gap-6"
    >
      <NuxtLink
        to="/"
        target="_blank"
        rel="noopener noreferrer"
        class="mr-auto flex w-full items-center justify-center gap-1.5 text-[16px] font-[760] tracking-[-0.034em] text-ink nav-link sm:gap-2.5 md:w-fit"
      >
        <img
          :src="toolkitIcon"
          width="25"
          height="25"
          alt=""
        />
        {{ t('name') }}
      </NuxtLink>
      <a
        :href="docs"
        target="_blank"
        rel="noopener noreferrer"
        class="nav-link"
        >{{ t('docs') }}</a
      >
      <a
        :href="`${docs}development/local`"
        target="_blank"
        rel="noopener noreferrer"
        class="nav-link"
        >{{ t('development') }}</a
      >
      <a
        :href="`${docs}privacy-policy`"
        target="_blank"
        rel="noopener noreferrer"
        class="nav-link"
        >{{ t('privacy') }}</a
      >
      <a
        :href="REPOSITORY_URL"
        target="_blank"
        rel="noopener noreferrer"
        class="nav-link"
        >GitHub</a
      >
    </footer>
  </div>
</template>
