<script lang="ts" setup>
import { useEventListener } from '@vueuse/core'
import { i18n } from '#i18n'
import ExtensionHelp from '~/components/shared/ExtensionHelp.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Toaster } from '~/components/ui/sonner'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import {
  DownloadSettings,
  ThemeSettings,
} from '~/features/preferences/components'
import BrowsingHistorySettings from '~/features/preferences/components/BrowsingHistorySettings.vue'
import { sections } from '~/features/preferences/constants/sections'
import ExtensionAbout from './ExtensionAbout.vue'

const { themeStyle } = useTheme()

useEventListener(window, 'hashchange', syncSection)

const overlayRef = useTemplateRef('overlayRef')

/**
 * Current settings fragment, including browser back and forward navigation.
 */
const hash = shallowRef(location.hash)

/**
 * Active category with downloads as the fallback for unknown fragments.
 */
const section = computed(
  () => sections.find(item => `#${item.id}` === hash.value) ?? sections[0],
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
  hash.value = location.hash
  window.scrollTo(0, 0)
}

/**
 * Writes narrow-screen selections to the same URL used by desktop links.
 */
function changeSection(event: Event) {
  if (event.target instanceof HTMLSelectElement) {
    location.hash = event.target.value
  }
}
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-background text-foreground font-sans"
  >
    <SurfaceHeader
      :title="t('extension.name')"
      class="border-b p-4 sm:px-8"
    >
      <a
        :aria-label="t('guide.title')"
        :title="t('guide.title')"
        href="#help"
        class="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary"
        ><UiIcon name="help"
      /></a>
    </SurfaceHeader>
    <div
      class="mx-auto grid max-w-232.5 gap-7 px-4 py-7 sm:px-5 md:grid-cols-[178px_minmax(0,1fr)] md:gap-12 md:py-12"
    >
      <aside>
        <h2 class="mb-5 px-2 text-2xl font-semibold">
          {{ t('common.settings') }}
        </h2>
        <nav
          :aria-label="t('common.settings')"
          class="hidden flex-wrap gap-1 sm:flex md:grid"
        >
          <a
            v-for="item in sections"
            :key="item.id"
            :href="`#${item.id}`"
            :aria-current="section.id === item.id ? 'page' : undefined"
            class="flex items-center gap-2 rounded-lg p-3 text-sm font-medium text-muted-foreground hover:bg-secondary aria-[current=page]:bg-control aria-[current=page]:text-foreground md:gap-3"
            ><UiIcon :name="item.icon" />{{ t(item.label) }}</a
          >
        </nav>
        <select
          @change="changeSection"
          :value="section.id"
          :aria-label="t('common.settings')"
          class="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm sm:hidden"
        >
          <option
            v-for="item in sections"
            :key="item.id"
            :value="item.id"
          >
            {{ t(item.label) }}
          </option>
        </select>
      </aside>
      <div class="min-w-0">
        <!-- Retain the explicit filename draft and beforeunload guard across hash changes. -->
        <div v-show="section.id === 'downloads'"><DownloadSettings /></div>
        <BrowsingHistorySettings v-if="section.id === 'browsing-history'" />
        <ThemeSettings v-if="section.id === 'appearance'" />
        <ExtensionHelp v-if="section.id === 'help'" />
        <ExtensionAbout v-if="section.id === 'about'" />
      </div>
    </div>
    <Toaster position="bottom-right" />
    <div ref="overlayRef" />
  </main>
</template>
