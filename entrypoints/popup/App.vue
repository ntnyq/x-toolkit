<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import IconButton from '~/components/shared/IconButton.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import ArchiveButton from '~/features/archive/ArchiveButton.vue'
import DownloadWorkspace from '~/features/media-selection/DownloadWorkspace.vue'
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
    />
    <div ref="overlayRef" />
  </main>
</template>
