<script lang="ts" setup>
import { computed } from 'vue'
import { i18n } from '#i18n'
import { Button } from '~/components/ui/button'
import Choice from './Choice.vue'
import type { Account } from '~/schemas/bookmarks/model'

/**
 * Library selection and progress shared with the bookmark list.
 */
const props = defineProps<{
  /**
   * Account currently displayed.
   */
  owner?: Account
  /**
   * Libraries stored on this device.
   */
  accounts: Account[]
  /**
   * A library operation is pending.
   */
  busy: boolean
  /**
   * A scan owns the progress controls.
   */
  isCollecting: boolean
}>()

/**
 * Request library actions from the page that owns the active scan.
 */
const emit = defineEmits<{
  /**
   * Switch libraries without changing the signed-in X account.
   */
  select: [viewerId: string]
  /**
   * Verify the current X account before collecting.
   */
  collect: []
  /**
   * Open the backup dialog.
   */
  backup: []
}>()

/**
 * Stable labels across scan progress updates.
 */
const accountLabels = computed(() =>
  Object.fromEntries(
    props.accounts.map(account => [account.viewerId, `@${account.handle}`]),
  ),
)
</script>

<template>
  <div class="mb-3 flex flex-wrap items-center gap-3">
    <h2 class="text-2xl font-semibold">{{ i18n.t('bookmarks.title') }}</h2>
    <div
      v-if="accounts.length && !busy"
      class="w-47 max-w-full"
    >
      <Choice
        @update:model-value="emit('select', $event)"
        :model-value="owner?.viewerId ?? ''"
        :options="accountLabels"
        :label="i18n.t('notes.account')"
      />
    </div>
    <div class="flex flex-wrap gap-2 sm:ml-auto">
      <Button
        @click="emit('collect')"
        v-if="owner"
        :disabled="busy"
        ><UiIcon name="refresh" />{{
          busy && !isCollecting
            ? i18n.t('common.loading')
            : i18n.t('bookmarks.collect')
        }}</Button
      >
      <Button
        @click="emit('backup')"
        :disabled="busy"
        variant="outline"
        >{{ i18n.t('bookmarks.backup') }}</Button
      >
    </div>
  </div>
</template>
