<script lang="ts" setup>
import { i18n } from '#i18n'
import { browser } from '#imports'
import IconButton from '~/components/shared/IconButton.vue'
import SurfaceHeader from '~/components/shared/SurfaceHeader.vue'
import { Button } from '~/components/ui/button'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useSponsorLinks } from '~/composables/useSponsorLinks'
import { useTheme } from '~/composables/useTheme'
import { ArchiveButton } from '~/features/archive'
import { BookmarkButton } from '~/features/bookmarks'
import { BrowsingHistoryButton } from '~/features/browsing-history'
import { DownloadWorkspace } from '~/features/media-selection'
import { NoteButton } from '~/features/notes'
import FollowingProgress from '~/features/relationships/components/FollowingProgress.vue'
import UnfollowProgress from '~/features/relationships/components/UnfollowProgress.vue'
import { useFollowingJob } from '~/features/relationships/composables/useFollowingJob'
import { SYNC_STATES } from '~/features/relationships/constants/job'
import { VisibilityButton } from '~/features/visibility'
import SupportLink from './SupportLink.vue'
import { useCurrentTabMedia } from './useCurrentTabMedia'

/**
 * Visibility of support links outside the About card.
 */
const { showSponsorLinks } = useSponsorLinks()

const {
  profile,
  snapshot,
  isLoading,
  requestError,
  isOutsideX,
  isDisconnected,
  refresh,
  reloadTab,
} = useCurrentTabMedia()
/**
 * Follow the current session even when the active tab is outside X.
 */
const {
  job,
  run,
  stop,
  pauseSync,
  resumeSync,
  batch,
  batchProgress,
  controlBatch,
} = useFollowingJob()

const { themeStyle } = useTheme()

const overlayRef = useTemplateRef('overlayRef')

/**
 * Open the relationship manager without activating the X sync tab.
 */
function openRelationships() {
  return browser.tabs.create({
    url: `${browser.runtime.getURL('/options.html')}#relationships`,
  })
}

provideOverlayTarget(overlayRef)
</script>

<template>
  <main
    :style="themeStyle"
    class="max-h-150 w-full max-w-[100vw] flex flex-col overflow-hidden bg-background text-foreground font-sans"
  >
    <SurfaceHeader
      :title="i18n.t('extension.name')"
      class="gap-1 px-2 [&_h1]:truncate [&>div]:gap-0.5"
    >
      <IconButton
        @click="
          browser.tabs.create({
            url: browser.runtime.getURL('/interaction-circle.html'),
          })
        "
        :label="i18n.t('circle.title')"
        icon="users"
      />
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
    <UnfollowProgress
      @control="controlBatch"
      @view="openRelationships"
      v-if="batch"
      :batch
      :summary="batchProgress"
      compact
    />
    <FollowingProgress
      @pause="pauseSync"
      @resume="resumeSync"
      @view="openRelationships"
      @stop="stop"
      v-if="run"
      :job="run"
      compact
    />
    <Button
      @click="openRelationships"
      v-if="
        !batch
        && job?.state === SYNC_STATES.failed
        && job.elapsedMs !== undefined
      "
      variant="outline"
      type="button"
      class="mx-3 mt-3 h-auto flex-col items-start rounded-lg border p-3 text-left text-sm whitespace-normal"
    >
      {{ i18n.t('followingSync.resumeFailed') }}
      <span class="block mt-1 underline">{{
        i18n.t('followingSync.details')
      }}</span>
    </Button>
    <DownloadWorkspace
      @refresh="refresh"
      @reload-tab="reloadTab"
      :snapshot
      :is-loading
      :request-error
      :is-outside-x
      :can-reload-tab="isDisconnected"
    >
      <template #actions>
        <SupportLink v-if="showSponsorLinks" />
      </template>
    </DownloadWorkspace>
    <div ref="overlayRef" />
  </main>
</template>
