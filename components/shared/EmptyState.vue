<script lang="ts" setup>
import { Empty, EmptyDescription, EmptyMedia } from '~/components/ui/empty'
import type { VNode } from 'vue'
import type { IconName } from '~/types/icon'

defineProps<{
  /**
   * Short description of the current state.
   */
  title: string
  /**
   * Next step, when the state needs explanation.
   */
  description?: string
  /**
   * Symbol for the empty view.
   */
  icon?: IconName
}>()

const slots = defineSlots<{
  default?: () => VNode[]
}>()
</script>

<template>
  <Empty
    class="flex-none justify-start gap-0 overflow-y-auto px-5 py-6.5 md:px-5 md:py-6.5"
    role="status"
  >
    <EmptyMedia
      class="mb-4 flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground"
    >
      <UiIcon :name="icon ?? 'video'" />
    </EmptyMedia>
    <h2 class="text-sm font-semibold">{{ title }}</h2>
    <EmptyDescription
      v-if="description"
      class="mt-2 max-w-72 text-balance whitespace-pre-line text-xs/relaxed text-muted-foreground"
    >
      {{ description }}
    </EmptyDescription>
    <div
      v-if="slots.default"
      class="mt-4"
    >
      <slot />
    </div>
  </Empty>
</template>
