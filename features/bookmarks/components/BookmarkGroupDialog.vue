<script lang="ts" setup>
import { computed } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Input } from '~/components/ui/input'
import { Label } from '~/components/ui/label'
import { normalize } from '../utils/query'
import type { Group } from '~/schemas/bookmarks/model'
import type { BookmarkDialogMode } from '../types'
import type { planGroups } from '../utils/query'

const props = defineProps<{
  /**
   * Groups in account order.
   */
  groups: Group[]
  /**
   * Current membership or naming operation.
   */
  mode: BookmarkDialogMode | undefined
  /**
   * Group being renamed or deleted.
   */
  editing: Group | undefined
  /**
   * Membership preview for the current selection.
   */
  changes: ReturnType<typeof planGroups>
  /**
   * Checked membership targets.
   */
  groupIds: string[]
  /**
   * Whether a transaction is already running.
   */
  busy: boolean
}>()

const emit = defineEmits<{
  save: []
  remove: []
  toggle: [id: string]
  confirm: []
}>()

/**
 * Draft name doubles as the membership search term.
 */
const groupName = defineModel<string>({ required: true })

/**
 * Normalize once per search instead of once per group.
 */
const visibleGroups = computed(() => {
  const term = normalize(groupName.value)

  return props.groups.filter(group => normalize(group.name).includes(term))
})
</script>

<template>
  <div class="flex gap-2">
    <Input
      @keydown.enter="!$event.isComposing && emit('save')"
      v-model="groupName"
      :placeholder="i18n.t('bookmarks.group')"
      :aria-label="i18n.t('bookmarks.group')"
      maxlength="32"
    />
    <Button
      @click="emit('save')"
      v-if="mode !== 'leave'"
      :disabled="busy || !groupName.trim()"
      >{{ i18n.t(editing ? 'bookmarks.rename' : 'bookmarks.create') }}</Button
    >
  </div>
  <Button
    @click="emit('remove')"
    v-if="editing"
    :disabled="busy"
    variant="outline"
    class="text-destructive"
    >{{ i18n.t('notes.delete') }}</Button
  >
  <template v-if="mode === 'join' || mode === 'leave'">
    <Label
      v-for="group in visibleGroups"
      :key="group.id"
      class="flex items-center gap-2 wrap-anywhere"
      ><Checkbox
        @update:model-value="emit('toggle', group.id)"
        :model-value="groupIds.includes(group.id)"
      />{{ group.name }}</Label
    >
    <p>
      {{
        i18n.t('bookmarks.groupStats', [
          changes.changed.length,
          changes.existing,
          changes.skipped,
        ])
      }}
    </p>
    <Button
      @click="emit('confirm')"
      :disabled="busy || !changes.changed.length"
      >{{ i18n.t(`bookmarks.${mode}`) }}</Button
    >
  </template>
</template>
