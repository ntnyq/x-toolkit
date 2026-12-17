<script lang="ts" setup>
import { i18n } from '#i18n'
import EmptyState from '~/components/shared/EmptyState.vue'
import IconButton from '~/components/shared/IconButton.vue'
import { Button } from '~/components/ui/button'
import PageMediaList from './PageMediaList.vue'
import type { PageMediaSnapshot } from '~/types/video'

/**
 * Current page capture and optional focus on a single post.
 */
const props = defineProps<{
  /**
   * Captured media and response-capture readiness for the current page.
   */
  snapshot: PageMediaSnapshot
  /**
   * Post to focus when the panel was opened from an inline button.
   */
  selectedPostId?: string
  /**
   * Completed one-based media positions supplied only for a history handoff.
   */
  completedMedia?: number[]
}>()

/**
 * Requests a fresh capture or clears the inline post filter.
 */
const emit = defineEmits<{
  refresh: []
  showAll: []
}>()

/**
 * All captured posts, or only the post targeted by the inline action.
 */
const visiblePosts = computed(() =>
  props.snapshot.posts.filter(
    post => !props.selectedPostId || post.id === props.selectedPostId,
  ),
)
</script>

<template>
  <div class="min-h-0 flex flex-auto flex-col">
    <div
      v-if="selectedPostId"
      class="flex shrink-0 items-center justify-between bg-secondary px-3.5 py-1"
    >
      <span
        v-if="completedMedia"
        class="flex items-center gap-1 text-xs text-muted-foreground"
        ><UiIcon
          name="history"
          class="size-3.5"
        />{{ i18n.t('browsingHistory.fromHistory') }}</span
      >
      <Button
        @click="emit('showAll')"
        variant="ghost"
        size="sm"
        class="text-xs text-muted-foreground"
        ><UiIcon name="back" />{{ i18n.t('common.showAll') }}</Button
      >
    </div>
    <PageMediaList
      v-if="visiblePosts.length"
      :completed-media
      :posts="visiblePosts"
    >
      <template #tools>
        <IconButton
          @click="emit('refresh')"
          :label="i18n.t('common.refresh')"
          icon="refresh"
        />
      </template>
    </PageMediaList>
    <EmptyState
      v-else
      :title="i18n.t('page.empty')"
      :description="
        snapshot.captureReady
          ? i18n.t('page.emptyReady')
          : i18n.t('page.emptyReload')
      "
    >
      <Button
        @click="emit('refresh')"
        variant="outline"
        size="sm"
        ><UiIcon name="refresh" />{{ i18n.t('common.refresh') }}</Button
      >
    </EmptyState>
  </div>
</template>
