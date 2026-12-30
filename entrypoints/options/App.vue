<script lang="ts" setup>
import { Heart } from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import { defineAsyncComponent } from 'vue'
import { i18n } from '#i18n'
import ExtensionHelp from '~/components/shared/ExtensionHelp.vue'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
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

const overlayRef = useTemplateRef('overlayRef')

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
  window.scrollTo(0, 0)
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
    class="min-h-screen bg-background text-foreground font-sans"
  >
    <SurfaceHeader
      :title="t('extension.name')"
      class="flex-wrap border-b p-4 sm:px-8"
    >
      <a
        v-if="section.id !== 'about'"
        href="#support"
        class="inline-flex min-h-8 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11 max-[350px]:max-w-32 text-center wrap-anywhere"
      >
        <Heart
          aria-hidden="true"
          class="size-4 shrink-0 max-[380px]:hidden"
        />{{ t('sponsor.title') }}
      </a>
      <HintTooltip :text="t('guide.title')"
        ><a
          :aria-label="t('guide.title')"
          href="#help"
          class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary pointer-coarse:size-11"
          ><UiIcon name="help" /></a
      ></HintTooltip>
    </SurfaceHeader>
    <div
      class="mx-auto grid max-w-255 gap-4 sm:gap-7 p-4 sm:py-7 sm:px-5 md:grid-cols-[208px_minmax(0,1fr)] md:gap-12 md:py-12"
    >
      <aside>
        <h2 class="hidden sm:block mb-5 px-2 text-2xl font-semibold">
          {{ t('common.settings') }}
        </h2>
        <SectionNav :active="section" />
        <Select
          @update:model-value="changeSection"
          :model-value="section.id"
        >
          <SelectTrigger
            :aria-label="t('common.settings')"
            class="h-11 font-semibold sm:hidden"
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
      </aside>
      <div
        :class="{
          'max-sm:[&_h2.text-xl]:sr-only': section.id !== 'interface-cleanup',
        }"
        class="min-w-0"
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
    <Toaster position="bottom-right" />
    <div ref="overlayRef" />
  </main>
</template>
