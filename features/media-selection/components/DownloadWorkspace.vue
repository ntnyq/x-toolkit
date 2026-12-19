<script lang="ts" setup>
import { i18n } from '#i18n'
import EmptyState from '~/components/shared/EmptyState.vue'
import { Button } from '~/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { DownloadHistory } from '~/features/downloads/components'
import DownloadPanel from './DownloadPanel.vue'
import type { PageMediaSnapshot } from '~/types/video'

/**
 * Current tab data and recovery options for the download workspace.
 */
interface Props {
  /**
   * Media captured on the current page.
   */
  snapshot: PageMediaSnapshot
  /**
   * Post selected by an inline download button.
   */
  selectedPostId?: string
  /**
   * Completed one-based media positions supplied only for a history handoff.
   */
  completedMedia?: number[]
  /**
   * Whether the popup is reading the current tab.
   * @default false
   */
  isLoading?: boolean
  /**
   * Current-tab access error; history remains independently available.
   */
  requestError?: string
  /**
   * Whether the popup can reconnect by reloading the selected X tab.
   * @default false
   */
  canReloadTab?: boolean
}

/**
 * Inputs shared by the media tab and its recovery controls.
 */
const props = defineProps<Props>()

/**
 * Delegates capture, tab reload and post navigation to the host.
 */
const emit = defineEmits<{
  refresh: []
  reloadTab: []
  showAll: []
}>()

/**
 * Active tab, reset to the media list when the focused post changes.
 */
const view = shallowRef<'videos' | 'history'>('videos')

/**
 * Media count across all posts, counting each broadcast once.
 */
const mediaCount = computed(() =>
  props.snapshot.posts.reduce(
    (count, post) => count + (post.broadcastId ? 1 : post.media.length),
    0,
  ),
)

watch(
  () => props.selectedPostId,
  () => {
    view.value = 'videos'
  },
)
</script>

<template>
  <Tabs
    v-model="view"
    class="min-h-0 flex-auto"
  >
    <div class="shrink-0 border-b border-border px-3.5">
      <TabsList
        :aria-label="i18n.t('panel.views')"
        class="h-9.75"
      >
        <TabsTrigger value="videos">
          <UiIcon
            name="images"
            class="size-4"
          />{{ i18n.t('page.tab')
          }}<span
            v-if="mediaCount"
            class="rounded-sm bg-secondary px-1.5 text-xs tabular-nums"
            >{{ mediaCount }}</span
          >
        </TabsTrigger>
        <TabsTrigger value="history">
          <UiIcon
            name="list"
            class="size-4"
          />{{ i18n.t('history.tab') }}</TabsTrigger
        >
      </TabsList>
    </div>
    <TabsContent
      value="history"
      class="min-h-0 flex-auto overflow-y-auto"
    >
      <DownloadHistory />
    </TabsContent>
    <TabsContent
      :hidden="view !== 'videos'"
      value="videos"
      class="min-h-0 flex-auto overflow-hidden data-[state=active]:flex data-[state=active]:flex-col"
      force-mount
    >
      <EmptyState
        v-if="isLoading"
        :title="i18n.t('page.scanning')"
      />
      <EmptyState
        v-else-if="requestError"
        :title="i18n.t('page.connectionUnavailable')"
        :description="requestError"
      >
        <Button
          @click="emit('reloadTab')"
          v-if="canReloadTab"
        >
          {{ i18n.t('page.reloadTab') }}
        </Button>
        <Button
          v-else
          as="a"
          href="https://x.com"
          target="_blank"
          rel="noreferrer"
        >
          {{ i18n.t('common.openX') }}
        </Button>
      </EmptyState>
      <DownloadPanel
        @refresh="emit('refresh')"
        @show-all="emit('showAll')"
        v-else
        :snapshot
        :completed-media
        :selected-post-id
      />
    </TabsContent>
  </Tabs>
</template>
