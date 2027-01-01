<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import CollapsibleSection from '~/components/ui/collapsible/CollapsibleSection.vue'
import { BATCH_ACTIONS } from '../constants'
import type { DETAIL_ACTIONS } from '../constants'

defineProps<{
  /**
   * Number of posts in the current action.
   */
  count: number
  /**
   * Whether a transaction is already running.
   */
  busy: boolean
}>()

const emit = defineEmits<{
  clear: []
  action: [action: (typeof DETAIL_ACTIONS)[number]]
}>()
</script>

<template>
  <div
    class="sticky bottom-3 mt-4 flex flex-wrap items-center gap-2 rounded-xl border bg-background p-3 shadow-lg"
  >
    <strong>{{ i18n.t('bookmarks.selected', [count]) }}</strong
    ><Button
      @click="emit('clear')"
      :aria-label="i18n.t('selection.clear')"
      size="icon-sm"
      variant="ghost"
      ><UiIcon name="close"
    /></Button>
    <Button
      @click="emit('action', action)"
      v-for="action in BATCH_ACTIONS"
      :key="action"
      :disabled="busy"
      :variant="action === 'save' ? 'default' : 'outline'"
      size="sm"
      >{{ i18n.t(`bookmarks.${action}`) }}</Button
    >
    <CollapsibleSection>
      <template #title>
        {{ i18n.t('common.more') }}
      </template>
      <Button
        @click="emit('action', 'remove')"
        :disabled="busy"
        variant="ghost"
        class="text-destructive"
        >{{ i18n.t('bookmarks.remove') }}</Button
      >
    </CollapsibleSection>
  </div>
</template>
