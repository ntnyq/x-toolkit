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
      class="shrink-0 px-3.5 pt-2"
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
