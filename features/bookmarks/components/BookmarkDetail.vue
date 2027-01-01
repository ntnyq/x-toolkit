<script lang="ts" setup>
import { computed } from 'vue'
import { i18n } from '#i18n'
import { SheetDescription, SheetTitle } from '~/components/ui/sheet'
import { DOWNLOAD_STATE_LABELS } from '~/features/downloads'
import { format } from '../utils/display'
import type { Group, StoredBookmark } from '~/schemas/bookmarks/model'
import type { MediaLink } from '../types'

const props = defineProps<{
  /**
   * Post displayed in the drawer.
   */
  detail: StoredBookmark
  /**
   * Groups in account display order.
   */
  groups: Group[]
  /**
   * Download receipts for the current account.
   */
  links: MediaLink[]
}>()

/**
 * Group receipts by one-based attachment index for the displayed post.
 */
const linksByIndex = computed(() => {
  const result = new Map<number, MediaLink[]>()

  for (const link of props.links) {
    if (link.postId !== props.detail.id) {
      continue
    }

    const list = result.get(link.index) ?? []

    list.push(link)
    result.set(link.index, list)
  }

  return result
})
/**
 * Respect the account order when displaying memberships.
 */
const groupNames = computed(() =>
  props.groups
    .filter(group => props.detail.groups.includes(group.id))
    .map(group => group.name)
    .join(' · '),
)
</script>

<template>
  <SheetTitle>{{ detail.name }} @{{ detail.author }}</SheetTitle>
  <SheetDescription
    >{{ detail.id }} ·
    {{
      i18n.t(
        detail.empty ? 'bookmarks.noText' : `bookmarks.${detail.completeness}`,
      )
    }}</SheetDescription
  >
  <p class="leading-relaxed whitespace-pre-wrap">{{ detail.text }}</p>
  <p v-if="detail.unavailable">{{ i18n.t('bookmarks.unavailable') }}</p>
  <div class="space-y-1 text-xs text-muted-foreground">
    <p>
      {{ i18n.t('bookmarks.published') }} ·
      {{ format(detail.createdAt) }}
    </p>
    <p>{{ i18n.t('bookmarks.collected') }} · {{ format(detail.first) }}</p>
    <p>{{ i18n.t('bookmarks.seen') }} · {{ format(detail.last) }}</p>
    <p>
      {{ i18n.t('notes.groups') }} ·
      {{ groupNames || i18n.t('bookmarks.ungrouped') }}
    </p>
  </div>
  <div
    v-for="(item, index) in detail.media"
    :key="index"
    class="rounded-lg border p-3"
  >
    {{ i18n.t(`archive.${item.kind}`) }} {{ index + 1 }} ·
    {{
      item.width
        ? `${item.width} × ${item.height}`
        : item.id || i18n.t('archive.review')
    }}
    <p v-if="item.manual">{{ i18n.t('archive.openPost') }}</p>
    <p
      v-for="link in linksByIndex.get(index + 1)"
      :key="link.key"
    >
      {{ link.filename }} ·
      {{
        link.needsImagePermission
          ? i18n.t('image.permissionDenied')
          : i18n.t(DOWNLOAD_STATE_LABELS[link.state])
      }}
    </p>
  </div>
</template>
