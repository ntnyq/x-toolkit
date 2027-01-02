<script lang="ts" setup>
// Load styles with the settings module so the inline startup panel can paint immediately.
import '~/assets/tailwind.css'
import { Heart, PanelLeft } from '@lucide/vue'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { i18n } from '#i18n'
import ExtensionHelp from '~/components/shared/ExtensionHelp.vue'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
import { Toaster } from '~/components/ui/sonner'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useSponsorLinks } from '~/composables/useSponsorLinks'
import { useTheme } from '~/composables/useTheme'
import { AiSettings } from '~/features/ai'
import { BackupSettings } from '~/features/backup'
import { BookmarkSettings } from '~/features/bookmarks'
import { ShortcutSettings } from '~/features/command-palette'
import { NoteSettings, parseNoteSource } from '~/features/notes'
import {
  BrowsingHistorySettings,
  CleanupSettings,
  DownloadSettings,
  PlayerSettings,
  PostBarSettings,
  PREFERENCE_HASHES,
  PREFERENCE_SECTIONS,
  ReadingSettings,
  ThemeSettings,
  useSectionOrder,
} from '~/features/preferences'
import { RelationshipSettings } from '~/features/relationships'
import ExtensionAbout from './ExtensionAbout.vue'
import SectionNav from './SectionNav.vue'

/**
 * Visibility of support links outside the About card.
 */
const { showSponsorLinks } = useSponsorLinks()

/**
 * Both navigation layouts use the saved order without changing the fallback route.
 */
const { orderedSections } = useSectionOrder()
const { themeStyle } = useTheme()

/**
 * Match Tailwind's md breakpoint so only the visible navigation mounts.
 */
const isNarrow = useMediaQuery('(width < 48rem)')

useEventListener(window, 'hashchange', syncSection)

/**
 * Scroll only the settings pane when the destination changes.
 */
const contentRef = useTemplateRef('contentRef')

const overlayRef = useTemplateRef('overlayRef')

/**
 * The sidebar starts expanded on each visit.
 */
const isCollapsed = shallowRef(false)

/**
 * Consume the initial shortcut once so refresh and back navigation keep the directory.
 */
const noteSource = shallowRef(parseNoteSource(location.hash))

if (noteSource.value) {
  history.replaceState(history.state, '', '#notes')
}

/**
 * Current settings fragment, including browser back and forward navigation.
 */
const hash = shallowRef(location.hash)

/**
 * Resolve supported subviews to their parent settings sections.
 */
const sectionHash = computed(() => {
  if (hash.value === '#support') {
    return '#about'
  }

  const subpaths: readonly string[] = Object.values(PREFERENCE_HASHES)

  return subpaths.includes(hash.value)
    ? hash.value.slice(0, hash.value.indexOf('/'))
    : hash.value
})

/**
 * Active category with the post action bar as the fallback for unknown fragments.
 */
const section = computed(
  () =>
    PREFERENCE_SECTIONS.find(item => `#${item.id}` === sectionHash.value)
    ?? PREFERENCE_SECTIONS[0],
)

/**
 * Mount the editor on first use and retain its draft and unload guard afterwards.
 */
const hasOpenedDownloads = computed<boolean>(
  opened => opened || section.value.id === 'downloads',
)

provideOverlayTarget(overlayRef)
/**
 * Translation lookup for this view.
 */
const { t } = i18n

/**
 * Restores the start of each newly selected settings category.
 */
function syncSection() {
  noteSource.value = undefined
  hash.value = location.hash
  contentRef.value?.scrollTo(0, 0)
}

/**
 * Writes narrow-screen selections to the same URL used by desktop links.
 * @param value - Section ID emitted by the settings selector.
 */
function changeSection(value: unknown) {
  const nextSection = PREFERENCE_SECTIONS.find(item => item.id === value)

  if (nextSection) {
    location.hash = nextSection.id
  }
}

// Wait for About to mount before focusing a direct link or a history navigation.
watchPostEffect(() => {
  if (hash.value === PREFERENCE_HASHES.hiddenCommands) {
    document
      .querySelector('[data-view="hidden"]')
      ?.scrollIntoView({ block: 'center' })
  }

  if (hash.value === '#support') {
    const heading = document.querySelector<HTMLElement>('#support')

    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView({ block: 'start' })
  }
})
</script>

<template>
  <main
    :style="themeStyle"
    :class="{ 'custom-accent': themeStyle['--xtk-theme-accent'] }"
    class="flex h-dvh bg-background text-foreground font-sans"
  >
    <SectionNav
      v-if="!isNarrow"
      :active="section"
      :collapsed="isCollapsed"
    />
    <div class="flex min-w-0 flex-1 flex-col">
      <header
        class="flex h-14 shrink-0 items-center gap-2 border-b px-3 text-sm sm:pr-7"
      >
        <AppIcon
          v-if="isNarrow"
          class="size-7 shrink-0"
        />
        <div
          v-else
          class="flex min-w-0 items-center gap-3"
        >
          <HintTooltip
            :text="
              t(isCollapsed ? 'theme.expandSidebar' : 'theme.collapseSidebar')
            "
          >
            <Button
              @click="isCollapsed = !isCollapsed"
              :aria-expanded="!isCollapsed"
              :aria-label="
                t(isCollapsed ? 'theme.expandSidebar' : 'theme.collapseSidebar')
              "
              aria-controls="settings-sidebar"
              variant="ghost"
              size="icon"
            >
              <PanelLeft class="size-5" />
            </Button>
          </HintTooltip>
          <span class="border-l pl-4 text-muted-foreground">{{
            t('common.settings')
          }}</span>
        </div>
        <Select
          @update:model-value="changeSection"
          v-if="isNarrow"
          :model-value="section.id"
        >
          <SelectTrigger
            :aria-label="t('common.settings')"
            class="h-11 min-w-0 flex-1 font-semibold"
          >
            <SelectValue>{{ t(section.label) }}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="item in orderedSections"
              :key="item.id"
              :value="item.id"
            >
              {{ t(item.label) }}
            </SelectItem>
          </SelectContent>
        </Select>
        <div
          v-show="section.id === 'downloads'"
          id="download-status"
          class="md:hidden"
        />
        <HintTooltip
          v-if="showSponsorLinks && section.id !== 'about'"
          :text="t('sponsor.title')"
        >
          <a
            :aria-label="t('sponsor.title')"
            href="#support"
            class="ml-auto flex shrink-0 size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary pointer-coarse:size-11"
          >
            <Heart
              aria-hidden="true"
              class="size-5"
            />
          </a>
        </HintTooltip>
      </header>
      <div
        ref="contentRef"
        class="min-h-0 flex-1 overflow-auto p-4 sm:p-7 lg:px-10"
      >
        <div
          :class="{
            'max-md:[&_h2.text-xl]:sr-only': section.id !== 'interface-cleanup',
          }"
          class="mx-auto max-w-200 md:[&_h2.text-xl]:text-[26px] md:[&_h2.text-xl]:tracking-tight md:[&_h2.text-xl]:mb-3"
        >
          <section
            v-if="section.id === 'post-bar'"
            class="grid min-w-0 gap-4"
          >
            <h2 class="text-xl font-semibold">{{ t('postBar.title') }}</h2>
            <PostBarSettings standalone />
          </section>
          <div
            v-if="hasOpenedDownloads"
            v-show="section.id === 'downloads'"
          >
            <DownloadSettings />
          </div>
          <AiSettings v-if="section.id === 'ai'" />
          <PlayerSettings v-if="section.id === 'player'" />
          <RelationshipSettings v-if="section.id === 'relationships'" />
          <NoteSettings
            v-if="section.id === 'notes'"
            :source="noteSource"
          />
          <ReadingSettings v-if="section.id === 'reading'" />
          <BookmarkSettings v-if="section.id === 'bookmarks'" />
          <BrowsingHistorySettings v-if="section.id === 'browsing-history'" />
          <CleanupSettings v-if="section.id === 'interface-cleanup'" />
          <ThemeSettings v-if="section.id === 'appearance'" />
          <ShortcutSettings
            v-if="section.id === 'shortcuts'"
            :key="hash"
          />
          <BackupSettings v-if="section.id === 'backup'" />
          <ExtensionHelp v-if="section.id === 'help'" />
          <ExtensionAbout v-if="section.id === 'about'" />
        </div>
      </div>
    </div>
    <Toaster position="bottom-right" />
    <div ref="overlayRef" />
  </main>
</template>

<style scoped>
/* Keep labels legible with light custom accents on both system color schemes. */
.custom-accent :deep(.bg-highlight) {
  background-color: color-mix(
    in srgb,
    var(--xtk-theme-accent) 13%,
    var(--xtk-default-background)
  );
}
.custom-accent :deep(.text-highlight-foreground) {
  color: color-mix(
    in srgb,
    var(--xtk-theme-accent) 32%,
    var(--xtk-default-ink)
  );
}
</style>
