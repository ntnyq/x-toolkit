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
  /**
   * Hover delay in milliseconds. Keyboard focus opens immediately.
   * @default 230
   */
  delayDuration?: number
}>()
</script>

<template>
  <TooltipProvider :delay-duration="delayDuration ?? 230">
    <Tooltip :disabled="!text">
      <TooltipTrigger as-child><slot /></TooltipTrigger>
      <TooltipContent class="wrap-anywhere">{{ text }}</TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>
