<script lang="ts" setup>
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import { Checkbox } from '~/components/ui/checkbox'
import { Label } from '~/components/ui/label'
import { BOOKMARK_SCOPES } from '~/schemas/bookmarks/scopes'
import { format } from '../utils/display'
import type { Account } from '~/schemas/bookmarks/model'
import type { parseBackup, planRestore } from '../utils/backup'

defineProps<{
  /**
   * Account displayed before the import.
   */
  owner: Account | undefined
  /**
   * Account revision used to plan the merge.
   */
  preview: Account
  /**
   * Validated backup volumes.
   */
  backup: Awaited<ReturnType<typeof parseBackup>>
  /**
   * Merge preview including text conflicts.
   */
  restore: ReturnType<typeof planRestore>
  /**
   * Conflicting post IDs approved for replacement.
   */
  replace: Set<string>
  /**
   * Whether a transaction is already running.
   */
  busy: boolean
}>()

const emit = defineEmits<{
  toggle: [id: string]
  confirm: []
}>()
</script>

<template>
  <p>
    @{{ backup.viewer.handle }} · {{ backup.viewer.viewerId }} ·
    {{ format(backup.at) }} ·
    {{
      backup.scope === BOOKMARK_SCOPES.selected
        ? i18n.t('bookmarks.selected', [backup.count])
        : i18n.t(`bookmarks.${backup.scope}`)
    }}
  </p>
  <strong>{{
    i18n.t('bookmarks.merge', [
      restore.added,
      restore.enriched,
      restore.duplicates,
      restore.conflicts.length,
    ])
  }}</strong>
  <div
    v-for="conflict in restore.conflicts"
    :key="conflict.old.id"
    class="rounded-lg border p-3 wrap-anywhere"
  >
    <strong>@{{ conflict.old.author }} · {{ conflict.old.id }}</strong>
    <p v-if="conflict.overflow">{{ i18n.t('bookmarks.overflow') }}</p>
    <template v-if="conflict.text"
      ><p class="my-2 whitespace-pre-wrap">{{ conflict.old.text }}</p>
      <p class="mb-2 bg-muted p-2 whitespace-pre-wrap">
        {{ conflict.incoming.text }}
      </p>
      <Label class="flex items-center gap-2"
        ><Checkbox
          @update:model-value="emit('toggle', conflict.old.id)"
          :model-value="replace.has(conflict.old.id)"
        />{{ i18n.t('bookmarks.replace') }}</Label
      ></template
    >
  </div>
  <Button
    @click="emit('confirm')"
    :disabled="busy"
    >{{
      owner && owner.viewerId !== preview.viewerId ? `@${owner.handle} → ` : ''
    }}@{{ preview.handle }} · {{ i18n.t('bookmarks.restore') }}</Button
  >
</template>
