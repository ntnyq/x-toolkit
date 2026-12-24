<script lang="ts" setup>
import { i18n } from '#i18n'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select'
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
  <Select v-model="viewerId">
    <SelectTrigger
      :aria-label="i18n.t('browsingHistory.account')"
      class="w-auto max-w-full text-muted-foreground"
    >
      <SelectValue :placeholder="i18n.t('browsingHistory.account')" />
    </SelectTrigger>
    <SelectContent>
      <SelectItem
        v-for="item in accounts"
        :key="item.viewerId"
        :value="item.viewerId"
      >
        @{{ item.handle }}
      </SelectItem>
    </SelectContent>
  </Select>
</template>
