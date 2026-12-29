<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import IconButton from '~/components/shared/IconButton.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import { ArchiveButton } from '~/features/archive/components'
import BookmarkButton from '~/features/bookmarks/BookmarkButton.vue'
import BrowsingHistoryButton from '~/features/browsing-history/components/BrowsingHistoryButton.vue'
import { DownloadWorkspace } from '~/features/media-selection/components'
import NoteButton from '~/features/notes/NoteButton.vue'
import VisibilityButton from '~/features/visibility/VisibilityButton.vue'
import SupportLink from './SupportLink.vue'
import { useCurrentTabMedia } from './useCurrentTabMedia'

const {
  profile,
  snapshot,
  isLoading,
  requestError,
  isDisconnected,
  refresh,
  reloadTab,
} = useCurrentTabMedia()
const { themeStyle } = useTheme()

const overlayRef = useTemplateRef('overlayRef')

provideOverlayTarget(overlayRef)
</script>

<template>
  <main
    :style="themeStyle"
    class="max-h-150 w-full max-w-[100vw] flex flex-col overflow-hidden bg-background text-foreground font-sans"
  >
    <SurfaceHeader :title="i18n.t('extension.name')">
      <NoteButton
        v-if="profile"
        :profile
      />
      <VisibilityButton v-if="profile" />
      <BookmarkButton />
      <BrowsingHistoryButton />
      <ArchiveButton :profile />
      <IconButton
        @click="browser.runtime.openOptionsPage()"
        :label="i18n.t('common.settings')"
        icon="settings"
      />
    </SurfaceHeader>
    <DownloadWorkspace
      @refresh="refresh"
      @reload-tab="reloadTab"
      :snapshot
      :is-loading
      :request-error
      :can-reload-tab="isDisconnected"
    >
      <template #actions><SupportLink /></template>
    </DownloadWorkspace>
    <div ref="overlayRef" />
  </main>
</template>
