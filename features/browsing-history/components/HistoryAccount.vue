<script lang="ts" setup>
import { i18n } from '#i18n'
import type { Viewer } from '~/schemas/browsing-history/model'

defineProps<{
  /**
   * Accounts available in this browser profile.
   */
  accounts: Viewer[]
}>()

/**
 * Selected account ID, independent of the current post author.
 */
const viewerId = defineModel<string>({ required: true })
</script>

<template>
  <select
    v-model="viewerId"
    :aria-label="i18n.t('browsingHistory.account')"
    class="min-h-9 max-w-full [field-sizing:content] cursor-pointer rounded-md bg-background px-1 text-sm text-muted-foreground hover:bg-secondary"
  >
    <option
      value=""
      disabled
    >
      {{ i18n.t('browsingHistory.account') }}
    </option>
    <option
      v-for="item in accounts"
      :key="item.viewerId"
      :value="item.viewerId"
    >
      @{{ item.handle }}
    </option>
  </select>
</template>
