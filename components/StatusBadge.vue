<script lang="ts" setup>
import { Badge } from '~/components/ui/badge'

defineProps<{
  /**
   * Meaning conveyed alongside the visible label.
   * @default 'neutral'
   */
  variant?: 'success' | 'warning' | 'danger' | 'info' | 'neutral'
}>()

/**
 * Semantic colors follow the inherited color scheme, including dim X pages.
 */
const COLORS = {
  /**
   * Confirmed positive result.
   */
  success:
    'bg-[light-dark(#dcfce7,#06382d)] text-[light-dark(#047047,#6ee7b7)]',
  /**
   * A finding that needs attention.
   */
  warning:
    'bg-[light-dark(#fef3c7,#422b0a)] text-[light-dark(#92400e,#fcd34d)]',
  /**
   * A failed operation.
   */
  danger: 'bg-[light-dark(#fee2e2,#451a20)] text-[light-dark(#b91c1c,#fca5a5)]',
  /**
   * Informational state or sample coverage.
   */
  info: 'bg-[light-dark(#e3efff,#102c52)] text-[light-dark(#175ac7,#93c5fd)]',
  /**
   * Unknown state or insufficient evidence.
   */
  neutral: 'bg-control text-muted-foreground',
} as const
</script>

<template>
  <Badge
    :class="COLORS[variant ?? 'neutral']"
    variant="outline"
    class="min-w-0 max-w-full shrink gap-1.5 rounded-md border-transparent whitespace-normal wrap-anywhere"
  >
    <span
      aria-hidden="true"
      class="size-1.5 shrink-0 rounded-full bg-current"
    />
    <span><slot /></span>
  </Badge>
</template>
