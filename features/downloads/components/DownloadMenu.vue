<script lang="ts" setup>
import * as v from 'valibot'
import { i18n } from '#i18n'
import HintTooltip from '~/components/shared/HintTooltip.vue'
import { Button } from '~/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu'
import {
  changeHistory,
  requestHistory,
} from '~/features/browsing-history/utils/client'
import type { DownloadStatus } from '../types'

/**
 * Current row and its display context.
 */
const props = defineProps<{
  /**
   * Queue row whose link is rechecked on demand.
   */
  item: DownloadStatus
}>()

/**
 * Asks the parent to toggle its native details element.
 */
const emit = defineEmits<{
  details: []
}>()

/**
 * Whether the current task has a verified visit for this viewer.
 */
const linked = shallowRef(false)
/**
 * Whether the most recent history request failed.
 */
const failed = shallowRef(false)

/**
 * Checks queue identity when the menu opens to avoid per-row background queries.
 */
async function checkLink(open: boolean) {
  if (!open) {
    return
  }

  failed.value = false
  linked.value = false

  try {
    const links = await requestHistory(
      { type: 'visits-links' },
      v.array(v.object({ id: v.number(), startedAt: v.number() })),
    )

    linked.value = links.some(
      link =>
        link.id === props.item.id && link.startedAt === props.item.startedAt,
    )
  } catch {
    failed.value = true
  }
}

/**
 * Requests the exact post across all retained dates for the linked account.
 */
async function openHistory() {
  try {
    await changeHistory({
      type: 'visits-open',
      downloadId: props.item.id,
      startedAt: props.item.startedAt,
    })
  } catch {
    failed.value = true
  }
}
</script>

<template>
  <DropdownMenu @update:open="checkLink"
    ><HintTooltip :text="i18n.t('common.more')"
      ><DropdownMenuTrigger as-child
        ><Button
          :aria-label="i18n.t('common.more')"
          size="icon-sm"
          variant="ghost"
          ><UiIcon
            :name="failed ? 'alert' : 'more'" /></Button></DropdownMenuTrigger
    ></HintTooltip>
    <DropdownMenuContent align="end">
      <DropdownMenuItem @select="emit('details')"
        ><UiIcon name="file" />{{
          i18n.t('download.details')
        }}</DropdownMenuItem
      >
      <DropdownMenuItem
        @select="openHistory"
        v-if="linked"
        ><UiIcon name="history" />{{
          i18n.t('browsingHistory.reverse')
        }}</DropdownMenuItem
      >
      <DropdownMenuItem as-child
        ><a
          :href="`https://x.com/i/status/${item.postId}`"
          target="_blank"
          rel="noreferrer"
          ><UiIcon name="external" />{{ i18n.t('archive.openPost') }}</a
        ></DropdownMenuItem
      >
    </DropdownMenuContent></DropdownMenu
  >
</template>
