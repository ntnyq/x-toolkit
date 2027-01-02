<script lang="ts" setup>
import { i18n } from '#i18n'
import JsonFilePicker from '~/components/shared/JsonFilePicker.vue'
import { Button } from '~/components/ui/button'
import { Card } from '~/components/ui/card'
import { Checkbox } from '~/components/ui/checkbox'
import { PREFERENCE_KEYS } from '../utils/config'
import type { Config } from '../utils/config'

defineProps<{
  /**
   * Preferences and viewer identifiers shared with the remote sync review.
   */
  selection: string[]
  /**
   * Account identifiers present in either configuration.
   */
  viewers: string[]
  /**
   * Local allowlists before applying the proposed changes.
   */
  accounts: Config['accounts']
  /**
   * Incoming allowlists while reviewing a file or remote configuration.
   */
  incoming?: Config['accounts']
  /**
   * Block file actions during an existing operation.
   */
  isBusy: boolean
}>()

/**
 * Keep selection changes and file operations in the review controller.
 */
const emit = defineEmits<{
  toggle: [keys: readonly string[]]
  exportFile: []
  inspectFile: [files: File[]]
}>()

/**
 * Localized backup field labels.
 */
const { t } = i18n
/**
 * Group portable keys by their existing settings sections.
 */
const GROUPS = [
  {
    label: 'settings.downloads',
    keys: PREFERENCE_KEYS.filter(
      key =>
        !key.startsWith('player.') && key !== 'theme' && key !== 'language',
    ),
  },
  {
    label: 'player.title',
    keys: PREFERENCE_KEYS.filter(key => key.startsWith('player.')),
  },
  { label: 'theme.title', keys: ['theme'] },
  { label: 'settings.language', keys: ['language'] },
] as const
</script>

<template>
  <Card class="gap-4 p-4 shadow-none"
    ><h3 class="text-base font-semibold">{{ t('backup.localBackup') }}</h3>
    <div class="grid gap-3 sm:grid-cols-2">
      <label
        v-for="group in GROUPS"
        :key="group.label"
        class="flex items-center gap-2"
        ><Checkbox
          @update:model-value="emit('toggle', group.keys)"
          :disabled="isBusy"
          :model-value="selection.includes(group.keys[0]!)"
        />{{ t(group.label) }}</label
      >
    </div>
    <div
      v-if="viewers.length"
      class="grid gap-3 border-t pt-3"
    >
      <h3 class="font-medium">{{ t('relationships.allowed') }} · X ID</h3>
      <label
        v-for="id in viewers"
        :key="id"
        class="flex flex-wrap items-center gap-2"
        ><Checkbox
          @update:model-value="emit('toggle', [id])"
          :disabled="isBusy"
          :model-value="selection.includes(id)"
        />{{ id }}
        <span class="text-muted-foreground"
          >{{ t('backup.local') }} {{ accounts[id]?.length ?? '—' }}
          <template v-if="incoming">
            · {{ t('backup.incoming') }}
            {{ incoming[id]?.length ?? '—' }}</template
          ></span
        ></label
      >
    </div>
    <div
      v-if="!incoming"
      class="flex flex-wrap gap-2"
    >
      <Button
        @click="emit('exportFile')"
        :disabled="isBusy || !selection.length"
        >{{ t('backup.export') }}</Button
      >
      <JsonFilePicker
        @select="emit('inspectFile', $event)"
        :disabled="isBusy"
        :label="t('backup.import')"
      />
    </div>
  </Card>
</template>
