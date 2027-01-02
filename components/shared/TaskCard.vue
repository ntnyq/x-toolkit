<script lang="ts" setup>
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '~/components/ui/card'
import { provideOverlayTarget } from '~/composables/useOverlayTarget'
import { useTheme } from '~/composables/useTheme'
import type { VNode } from 'vue'

defineProps<{
  /**
   * Main heading for the standalone task page.
   */
  title: string
}>()

/**
 * Optional heading and action content surrounding the task status.
 */
const slots = defineSlots<{
  icon?: () => VNode[]
  description?: () => VNode[]
  default: () => VNode[]
  actions?: () => VNode[]
}>()

/**
 * Saved accent colors shared by the task and its menus.
 */
const { themeStyle } = useTheme()

/**
 * Themed portal destination outside the card layout.
 */
const overlayRef = useTemplateRef('overlayRef')

provideOverlayTarget(overlayRef)
</script>

<template>
  <main
    :style="themeStyle"
    class="min-h-screen bg-muted/50 px-4 py-8 text-foreground font-sans sm:pt-[clamp(3rem,15vh,9rem)]"
  >
    <Card class="mx-auto max-w-115 gap-4 py-5 shadow-sm sm:py-7">
      <CardHeader class="gap-2 px-5 sm:px-7">
        <CardTitle
          as="h1"
          class="flex items-center gap-3 text-xl"
        >
          <slot name="icon" />
          {{ title }}
        </CardTitle>
        <slot name="description" />
      </CardHeader>
      <CardContent class="min-w-0 space-y-5 px-5 sm:px-7">
        <slot />
      </CardContent>
      <CardFooter
        v-if="slots.actions"
        class="flex-wrap gap-2 px-5 sm:px-7"
      >
        <slot name="actions" />
      </CardFooter>
    </Card>
    <div ref="overlayRef" />
  </main>
</template>
