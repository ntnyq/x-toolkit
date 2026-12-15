<script lang="ts" setup>
import { FolderArchive } from '@lucide/vue'
import { i18n } from '#i18n'
import { TooltipProvider } from '~/components/ui/tooltip'
import { sendArchiveRequest } from '../utils/client'
import ArchiveIcon from './ArchiveIcon.vue'

/**
 * Context for opening the archive from a profile or the popup.
 */
const props = defineProps<{
  /**
   * Profile handle for the action label, omitted for general archive history.
   */
  profile?: string
}>()

/**
 * Whether the last attempt to open the archive failed.
 */
const failed = shallowRef(false)

/**
 * Accessible action name or error feedback for the last attempt.
 */
const label = computed(() =>
  failed.value
    ? i18n.t('errors.actionFailed')
    : props.profile
      ? i18n.t('archive.account', [props.profile])
      : i18n.t('archive.history'),
)

/**
 * Requests an archive tab and updates the button's failure state.
 */
async function open() {
  try {
    await sendArchiveRequest({ type: 'open-archive' })
    failed.value = false
  } catch {
    failed.value = true
  }
}
</script>

<template>
  <TooltipProvider :delay-duration="230"
    ><ArchiveIcon
      @click="open"
      :icon="FolderArchive"
      :label
      size="icon-sm"
      class="text-muted-foreground hover:text-foreground"
  /></TooltipProvider>
</template>
