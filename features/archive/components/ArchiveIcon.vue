<script lang="ts" setup>
import { Button } from '~/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '~/components/ui/tooltip'
import type { Component } from 'vue'

/**
 * Accessible icon button with an optional visible caption.
 */
interface Props {
  /**
   * Full action name for assistive technology and the tooltip.
   */
  label: string
  /**
   * Action symbol.
   */
  icon: Component
  /**
   * Optional count or short caption beside the icon.
   */
  caption?: number | string
}

defineProps<Props>()

defineOptions({ inheritAttrs: false })
</script>

<template>
  <Tooltip>
    <TooltipTrigger as-child>
      <Button
        :aria-label="label"
        :size="caption === undefined ? 'icon' : 'default'"
        variant="ghost"
        v-bind="$attrs"
      >
        <component :is="icon" />
        <span v-if="caption !== undefined">{{ caption }}</span>
      </Button>
    </TooltipTrigger>
    <TooltipContent :side-offset="7">{{ label }}</TooltipContent>
  </Tooltip>
</template>
