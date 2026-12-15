<script lang="ts" setup>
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
  <div
    class="flex flex-col items-center overflow-y-auto px-5 py-6.5 text-center"
    role="status"
  >
    <div
      class="mb-4 flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground"
    >
      <UiIcon :name="icon ?? 'video'" />
    </div>
    <h2 class="text-sm font-semibold">{{ title }}</h2>
    <p
      v-if="description"
      class="mt-2 max-w-72 text-balance whitespace-pre-line text-xs text-muted-foreground leading-relaxed"
    >
      {{ description }}
    </p>
    <div
      v-if="slots.default"
      class="mt-4"
    >
      <slot />
    </div>
  </div>
</template>
