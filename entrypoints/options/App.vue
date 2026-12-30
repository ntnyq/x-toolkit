<script lang="ts" setup>
import { ChevronRight, Heart, PanelLeft } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { defineAsyncComponent } from 'vue'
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
import { useTheme } from '~/composables/useTheme'
import { AiSettings } from '~/features/ai'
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
 * Both navigation layouts use the saved order without changing the fallback route.
 */
const { orderedSections } = useSectionOrder()
const { themeStyle } = useTheme()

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

/**
 * Consume only a local SHA-256 key on the initial library navigation.
 */
const memeHash = shallowRef(/^#memes\/([a-f0-9]{64})$/.exec(location.hash)?.[1])

if (memeHash.value) {
  history.replaceState(history.state, '', '#memes')
}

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

  if (hash.value === PREFERENCE_HASHES.relationshipActivity) {
    return '#relationships'
  }

  if (hash.value === PREFERENCE_HASHES.hiddenCommands) {
    return '#shortcuts'
  }

  if (hash.value === PREFERENCE_HASHES.cleanupStatistics) {
    return '#interface-cleanup'
  }

  return hash.value
})

/**
 * Active category with the post action bar as the fallback for unknown fragments.
 */
const section = computed(
  () =>
    PREFERENCE_SECTIONS.find(item => `#${item.id}` === sectionHash.value)
    ?? PREFERENCE_SECTIONS[0],
)

provideOverlayTarget(overlayRef)
/**
 * Translation lookup for this view.
 */
const { t } = i18n

/**
 * Keep the local search dictionary out of unrelated settings sections.
 */
const MemeSettings = defineAsyncComponent(
  () => import('~/features/memes/components/MemeSettings.vue'),
)

/**
 * Restores the start of each newly selected settings category.
 */
function syncSection() {
  memeHash.value = undefined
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
    class="flex h-dvh bg-background text-foreground font-sans"
  >
    <SectionNav
      :active="section"
      :collapsed="isCollapsed"
    />
    <div class="flex min-w-0 flex-1 flex-col">
      <header
        class="flex h-16 shrink-0 items-center gap-3 border-b px-4 text-sm sm:pr-7"
      >
        <div class="hidden min-w-0 items-center gap-3 md:flex">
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
          <ChevronRight
            aria-hidden="true"
            class="size-3.5 text-muted-foreground"
          />
          <span class="truncate font-medium">{{ t(section.label) }}</span>
        </div>
        <AppIcon class="size-7 shrink-0 md:hidden" />
        <Select
          @update:model-value="changeSection"
          :model-value="section.id"
        >
          <SelectTrigger
            :aria-label="t('common.settings')"
            class="h-11 min-w-0 flex-1 font-semibold md:hidden"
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
        <HintTooltip
          v-if="section.id !== 'about'"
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
        class="min-h-0 flex-1 overflow-auto p-4 sm:px-7 sm:py-8 lg:px-10 lg:py-11"
      >
        <div
          :class="{
            'max-md:[&_h2.text-xl]:sr-only': section.id !== 'interface-cleanup',
          }"
          class="mx-auto max-w-200 md:[&_h2.text-xl]:text-3xl md:[&_h2.text-xl]:tracking-tight md:[&_h2.text-xl]:mb-3"
        >
          <section v-if="section.id === 'post-bar'">
            <h2 class="mb-4 text-xl font-semibold">{{ t('postBar.title') }}</h2>
            <PostBarSettings standalone />
          </section>
          <!-- Retain the explicit filename draft and beforeunload guard across hash changes. -->
          <div v-show="section.id === 'downloads'"><DownloadSettings /></div>
          <AiSettings v-if="section.id === 'ai'" />
          <PlayerSettings v-if="section.id === 'player'" />
          <RelationshipSettings v-if="section.id === 'relationships'" />
          <MemeSettings
            v-if="section.id === 'memes'"
            :initial-hash="memeHash"
          />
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
          <ExtensionHelp v-if="section.id === 'help'" />
          <ExtensionAbout v-if="section.id === 'about'" />
        </div>
      </div>
    </div>
    <Toaster position="bottom-right" />
    <div ref="overlayRef" />
  </main>
</template>
