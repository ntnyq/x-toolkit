<script lang="ts" setup>
import { FolderArchive } from '@lucide/vue'
import { i18n } from '#i18n'
import { TooltipProvider } from '~/components/ui/tooltip'
import ArchiveIcon from './ArchiveIcon.vue'
import { send } from './client'

const props = defineProps<{
  profile?: string
}>()

const failed = shallowRef(false)

const label = computed(() =>
  failed.value
    ? i18n.t('errors.actionFailed')
    : props.profile
      ? i18n.t('archive.account', [props.profile])
      : i18n.t('archive.history'),
)

async function open() {
  try {
    await send({ type: 'open-archive' })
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
