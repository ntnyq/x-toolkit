<script lang="ts" setup>
import { ScanEye } from '@lucide/vue'
import { i18n } from '#i18n'
import { browser } from '#imports'
import { TooltipProvider } from '~/components/ui/tooltip'
import { ArchiveIcon } from '~/features/archive'
import { VISIBILITY_MESSAGES } from '../constants/checks'

/**
 * Report a rejected request through the action's accessible label.
 */
const hasError = shallowRef(false)

/**
 * Ask the background to resolve the source tab before opening the report.
 */
async function openVisibility() {
  try {
    hasError.value =
      (await browser.runtime.sendMessage({ type: VISIBILITY_MESSAGES.open }))
      !== true
  } catch {
    hasError.value = true
  }
}
</script>

<template>
  <TooltipProvider :delay-duration="230"
    ><ArchiveIcon
      @click="openVisibility"
      :icon="ScanEye"
      :label="i18n.t(hasError ? 'errors.actionFailed' : 'visibility.title')"
      size="icon-sm"
      class="text-muted-foreground hover:text-foreground"
  /></TooltipProvider>
</template>
