<script lang="ts" setup>
import { i18n } from '#i18n'
import {
  Pagination,
  PaginationNext,
  PaginationPrevious,
} from '~/components/ui/pagination'
import { BOOKMARK_PAGE_SIZE } from '../constants'

defineProps<{
  /**
   * Total filtered bookmark count.
   */
  total: number
}>()

/**
 * Zero-based library page bound to the one-based pagination control.
 */
const page = defineModel<number>('page', { required: true })
</script>

<template>
  <Pagination
    @update:page="page = $event - 1"
    v-if="total > BOOKMARK_PAGE_SIZE"
    :page="page + 1"
    :items-per-page="BOOKMARK_PAGE_SIZE"
    :total
    :aria-label="i18n.t('bookmarks.title')"
    class="items-center gap-3 py-5"
  >
    <PaginationPrevious class="border border-input">{{
      i18n.t('archive.previous')
    }}</PaginationPrevious>
    {{ page + 1 }} / {{ Math.ceil(total / BOOKMARK_PAGE_SIZE) }}
    <PaginationNext class="border border-input">{{
      i18n.t('archive.next')
    }}</PaginationNext>
  </Pagination>
</template>
