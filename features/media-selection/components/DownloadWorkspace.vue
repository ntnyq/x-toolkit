<script lang="ts" setup>
import { i18n } from '#i18n'
import EmptyState from '~/components/shared/EmptyState.vue'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import { ScrollArea } from '~/components/ui/scroll-area'
import { Skeleton } from '~/components/ui/skeleton'
import { Spinner } from '~/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs'
import { DownloadHistory } from '~/features/downloads'
import { MEDIA_VIEWS } from '../constants'
import DownloadPanel from './DownloadPanel.vue'
import type { VNode } from 'vue'
import type { PageMediaSnapshot } from '~/types/video'
import type { MediaView } from '../constants'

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
  /**
   * Show first-use instructions when the popup is opened outside X.
   */
  isOutsideX?: boolean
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
 * Compact the tabs only when the host provides additional actions.
 */
const slots = defineSlots<{
  /**
   * Optional popup navigation outside the media tab list.
   */
  actions?: () => VNode[]
}>()

/**
 * Active tab, reset to the media list when the focused post changes.
 */
const view = shallowRef<MediaView>(MEDIA_VIEWS.videos)

/**
 * Initial exact author filter for a history command, cleared on tab changes.
 */
const historyAuthor = shallowRef('')

/**
 * Media count across all posts, counting each broadcast once.
 */
const mediaCount = computed(() =>
  props.snapshot.posts.reduce(
    (count, post) => count + (post.broadcastId ? 1 : post.media.length),
    0,
  ),
)

watch(view, tab => {
  if (tab !== MEDIA_VIEWS.history) {
    historyAuthor.value = ''
  }
})

watch(
  () => props.selectedPostId,
  () => {
    view.value = MEDIA_VIEWS.videos
  },
)

defineExpose({
  /**
   * Select the requested workspace tab from a palette command.
   * @param tab - Media list or download history.
   * @param author - Exact author filter for the history tab.
   */
  showView(tab: MediaView, author = '') {
    historyAuthor.value = author
    view.value = tab
  },
})
</script>

<template>
  <Tabs
    v-model="view"
    class="min-h-0 flex-auto"
  >
    <div class="flex shrink-0 items-center gap-3 border-b border-border px-3.5">
      <TabsList
        :aria-label="i18n.t('panel.views')"
        :class="{
          'max-[330px]:gap-3 max-[330px]:[&_svg]:hidden pointer-coarse:h-11':
            slots.actions,
        }"
        class="h-9.75 w-auto shrink-0"
      >
        <TabsTrigger :value="MEDIA_VIEWS.videos">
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
        <TabsTrigger :value="MEDIA_VIEWS.history">
          <UiIcon
            name="list"
            class="size-4"
          />{{ i18n.t('history.tab') }}</TabsTrigger
        >
      </TabsList>
      <slot name="actions" />
    </div>
    <TabsContent
      :value="MEDIA_VIEWS.history"
      class="min-h-0 flex-auto overflow-hidden data-[state=active]:flex data-[state=active]:flex-col"
    >
      <ScrollArea class="min-h-0 flex-auto"
        ><DownloadHistory
          :key="historyAuthor"
          :initial-author="historyAuthor"
          ><template
            v-if="slots.actions"
            #empty
            ><Button @click="view = MEDIA_VIEWS.videos">{{
              i18n.t('history.viewMedia')
            }}</Button></template
          ></DownloadHistory
        ></ScrollArea
      >
    </TabsContent>
    <TabsContent
      :hidden="view !== MEDIA_VIEWS.videos"
      :value="MEDIA_VIEWS.videos"
      class="min-h-0 flex-auto overflow-hidden data-[state=active]:flex data-[state=active]:flex-col"
      force-mount
    >
      <div
        v-if="isLoading"
        role="status"
        class="space-y-3 p-4"
      >
        <p class="flex items-center gap-2 text-sm">
          <Spinner />{{ i18n.t('page.scanning') }}
        </p>
        <Skeleton
          v-for="n in 2"
          :key="n"
          class="h-12"
        />
      </div>
      <EmptyState
        v-else-if="requestError"
        :title="
          i18n.t(isOutsideX ? 'page.openMedia' : 'page.connectionUnavailable')
        "
        :description="requestError"
      >
        <HintTooltip
          v-if="canReloadTab"
          :text="i18n.t('page.reloadTabHint')"
          ><Button @click="emit('reloadTab')">
            {{ i18n.t('page.reloadTab') }}
          </Button></HintTooltip
        >
        <Button
          v-else-if="isOutsideX"
          as="a"
          href="https://x.com"
          target="_blank"
          rel="noreferrer"
        >
          {{ i18n.t('common.openX') }}
        </Button>
        <Button
          @click="emit('refresh')"
          v-else
          >{{ i18n.t('common.retry') }}</Button
        >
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
