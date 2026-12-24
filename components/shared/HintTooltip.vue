<script lang="ts" setup>
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '~/components/ui/tooltip'

defineProps<{
  /**
   * Supplementary text displayed on hover or keyboard focus.
   */
  text?: string
}>()
</script>

<template>
  <TooltipProvider :delay-duration="230">
    <Tooltip :disabled="!text">
      <TooltipTrigger as-child><slot /></TooltipTrigger>
      <TooltipContent class="wrap-anywhere">{{ text }}</TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>
